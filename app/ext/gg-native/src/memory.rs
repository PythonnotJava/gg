//! Application-private long-term memory. The quota covers all workspaces and indices.
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const MB: i64 = 1024 * 1024;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn connect(dir: &str) -> Result<Connection> {
    // The Windows development and headless hosts can omit process.dataDir.
    // Never fall back to the current project directory for personal data.
    let root = if dir.is_empty() {
        let base = std::env::var_os("LOCALAPPDATA").ok_or("应用数据目录不可用")?;
        Path::new(&base).join("com.ggagent.desktop")
    } else {
        Path::new(dir).to_path_buf()
    };
    if !root.is_absolute() {
        return Err("应用数据目录不可用".into());
    }
    std::fs::create_dir_all(&root)?;
    let db = Connection::open(root.join("gg-memory.sqlite3"))?;
    db.busy_timeout(std::time::Duration::from_secs(4))?;
    // FULL moves free pages to the end and truncates the file on each commit.
    db.execute_batch(
        "
        PRAGMA auto_vacuum=FULL;
        PRAGMA foreign_keys=ON;
        PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS quota(
            id INTEGER PRIMARY KEY, mb INTEGER NOT NULL, removed INTEGER NOT NULL);
        INSERT OR IGNORE INTO quota VALUES(1,2048,0);
        CREATE TABLE IF NOT EXISTS prefs(
            workspace TEXT PRIMARY KEY, mode TEXT NOT NULL, provider TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS facts(
            id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL,
            field TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL,
            updated INTEGER NOT NULL, touched INTEGER NOT NULL, pinned INTEGER NOT NULL,
            UNIQUE(workspace,field));
        CREATE INDEX IF NOT EXISTS timeline ON facts(workspace,pinned DESC,updated DESC,id DESC);
        CREATE INDEX IF NOT EXISTS eviction ON facts(pinned,source,touched,id);
        CREATE TABLE IF NOT EXISTS tags(
            fact INTEGER NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
            term TEXT NOT NULL, workspace TEXT NOT NULL, PRIMARY KEY(fact,term)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS lookup ON tags(workspace,term,fact DESC);
    ",
    )?;
    Ok(db)
}

fn bytes(db: &Connection) -> Result<i64> {
    Ok(db.query_row(
        "SELECT page_size*(page_count-freelist_count)
        FROM pragma_page_size,pragma_page_count,pragma_freelist_count",
        [],
        |r| r.get(0),
    )?)
}

fn trim(db: &Connection, limit: i64) -> Result<usize> {
    // Keep a small margin for new inserts and avoid a full scan on ordinary writes.
    if bytes(db)? <= limit {
        return Ok(0);
    }
    let mut removed = 0;
    let target = limit - (limit / 20).min(4 * MB);
    // A batch never crosses a priority boundary. Do not sacrifice a manual or
    // pinned entry merely to meet the headroom target when already under quota.
    for (pinned, source) in [
        (false, "auto"),
        (false, "user"),
        (true, "auto"),
        (true, "user"),
    ] {
        if bytes(db)? <= limit {
            break;
        }
        while bytes(db)? > target {
            let batch = ((bytes(db)? - limit) / 8192).clamp(8, 1024);
            let n = db.execute(
                "DELETE FROM facts WHERE id IN (
                 SELECT id FROM facts WHERE pinned=?1 AND source=?2
                 ORDER BY touched,id LIMIT ?3)",
                params![pinned, source, batch],
            )?;
            removed += n;
            if n < batch as usize {
                break;
            }
        }
    }
    if bytes(db)? > limit {
        return Err("容量过小，无法保存设置".into());
    }
    db.execute("UPDATE quota SET removed=removed+?1 WHERE id=1", [removed])?;
    Ok(removed)
}

fn item(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":r.get::<_,i64>(0)?.to_string(),"text":r.get::<_,String>(1)?,
        "source":r.get::<_,String>(2)?,"updated":r.get::<_,i64>(3)?,"pinned":r.get::<_,bool>(4)?}),
    )
}

fn terms(value: &Value) -> impl Iterator<Item = &str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 100)
        .take(96)
}

fn save(db: &Connection, ws: &str, entry: &Value, now: i64) -> Result<i64> {
    let text = entry["text"].as_str().unwrap_or("").trim();
    let field = entry["field"].as_str().unwrap_or("");
    if text.is_empty() || text.chars().count() > 160 || field.is_empty() || field.len() > 1024 {
        return Err("记忆内容不符合要求".into());
    }
    let source = if entry["source"] == "auto" {
        "auto"
    } else {
        "user"
    };
    let existing: Option<i64> = db
        .query_row(
            "SELECT id FROM facts WHERE workspace=?1 AND field=?2",
            params![ws, field],
            |r| r.get(0),
        )
        .optional()?;
    let id = if let Some(raw) = entry["id"].as_str() {
        let id: i64 = raw.parse()?;
        if existing.is_some_and(|other| other != id) {
            return Err("已有同类记忆，请编辑原条目".into());
        }
        if db.execute(
            "UPDATE facts SET text=?1,field=?2,source='user',updated=?3,touched=?3
            WHERE workspace=?4 AND id=?5",
            params![text, field, now, ws, id],
        )? == 0
        {
            return Err("记忆已删除，请刷新列表".into());
        }
        id
    } else {
        db.query_row(
            "INSERT INTO facts(workspace,field,text,source,updated,touched,pinned)
            VALUES (?1,?2,?3,?4,?5,?5,0)
            ON CONFLICT(workspace,field) DO UPDATE SET text=excluded.text,
            updated=excluded.updated,touched=excluded.touched,source=max(source,excluded.source)
            RETURNING id",
            params![ws, field, text, source, now],
            |r| r.get(0),
        )?
    };
    db.execute("DELETE FROM tags WHERE fact=?1", [id])?;
    let mut insert = db.prepare("INSERT OR IGNORE INTO tags VALUES(?1,?2,?3)")?;
    for term in terms(&entry["terms"]) {
        insert.execute(params![id, term, ws])?;
    }
    Ok(id)
}

// Read only a bounded candidate set, even when years of memories are on disk.
fn candidates(db: &Connection, ws: &str, input: &Value) -> Result<Value> {
    let mut ids = HashSet::new();
    let mut recent = db.prepare(
        "SELECT id FROM facts WHERE workspace=?1
        ORDER BY pinned DESC,updated DESC,id DESC LIMIT 48",
    )?;
    for id in recent.query_map([ws], |r| r.get::<_, i64>(0))? {
        ids.insert(id?);
    }
    let mut lookup = db.prepare(
        "SELECT fact FROM tags WHERE workspace=?1 AND term=?2 ORDER BY fact DESC LIMIT 24",
    )?;
    for term in terms(&input["terms"]).take(28) {
        for id in lookup.query_map(params![ws, term], |r| r.get::<_, i64>(0))? {
            ids.insert(id?);
        }
    }
    let mut read =
        db.prepare("SELECT id,text,source,updated,pinned FROM facts WHERE workspace=?1 AND id=?2")?;
    let mut items = Vec::new();
    for id in ids {
        items.push(read.query_row(params![ws, id], item)?);
    }
    Ok(json!(items))
}

fn list(db: &Connection, ws: &str, input: &Value) -> Result<Value> {
    let mut query = db.prepare(
        "SELECT id,text,source,updated,pinned FROM facts
        WHERE workspace=?1 AND (?2='' OR instr(lower(text),lower(?2))>0)
        ORDER BY pinned DESC,updated DESC,id DESC LIMIT 21 OFFSET ?3",
    )?;
    let filter = input["query"].as_str().unwrap_or("");
    let offset = input["offset"].as_i64().unwrap_or(0).max(0);
    let items = query
        .query_map(params![ws, filter, offset], item)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!(items))
}

fn run(dir: &str, ws: &str, input: Value) -> Result<Value> {
    if ws.is_empty() {
        return Err("请先打开工作区".into());
    }
    let mut db = connect(dir)?;
    let op = input["op"].as_str().unwrap_or("");
    if op == "list" {
        return list(&db, ws, &input);
    }
    if op == "recall" {
        return candidates(&db, ws, &input);
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as i64;
    let mut saved = Vec::new();
    match op {
        "status" => (),
        "save" => {
            for entry in input["items"]
                .as_array()
                .ok_or("没有记忆内容")?
                .iter()
                .take(3)
            {
                saved.push(save(&tx, ws, entry, now)?);
            }
        }
        "config" => {
            if let Some(limit) = input["limit"].as_i64() {
                if !(1..=65536).contains(&limit) {
                    return Err("容量范围为 1–65536 MB".into());
                }
                tx.execute("UPDATE quota SET mb=?1 WHERE id=1", [limit])?;
            }
            let mode = input["mode"].as_str().ok_or("缺少记忆模式")?;
            if !matches!(mode, "auto" | "manual" | "off") {
                return Err("记忆模式异常".into());
            }
            let provider = input["provider"].as_str().unwrap_or("");
            tx.execute(
                "INSERT OR REPLACE INTO prefs VALUES(?1,?2,?3)",
                params![ws, mode, provider],
            )?;
        }
        "pin" | "remove" => {
            let id: i64 = input["id"].as_str().ok_or("缺少编号")?.parse()?;
            if op == "remove" {
                tx.execute(
                    "DELETE FROM facts WHERE workspace=?1 AND id=?2",
                    params![ws, id],
                )?;
            } else if tx.execute(
                "UPDATE facts SET pinned=1-pinned WHERE workspace=?1 AND id=?2
                AND (pinned=1 OR (SELECT count(*) FROM facts WHERE workspace=?1 AND pinned=1)<3)",
                params![ws, id],
            )? == 0
            {
                return Err("每个工作区最多置顶 3 条".into());
            }
        }
        "clear" => {
            tx.execute("DELETE FROM facts WHERE workspace=?1", [ws])?;
        }
        "touch" => {
            for id in terms(&input["ids"]).take(5) {
                tx.execute(
                    "UPDATE facts SET touched=?1 WHERE workspace=?2 AND id=?3",
                    params![now, ws, id],
                )?;
            }
        }
        _ => return Err("未知记忆操作".into()),
    }
    let limit: i64 = tx.query_row("SELECT mb FROM quota WHERE id=1", [], |r| r.get(0))?;
    let freed = trim(&tx, limit * MB)?;
    let retained = saved.iter().all(|id| {
        tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM facts WHERE id=?1)",
            [id],
            |r| r.get::<_, bool>(0),
        )
        .unwrap_or(false)
    });
    tx.commit()?;
    if !retained {
        return Err("已达到容量上限，当前条目未保留".into());
    }
    if op == "touch" {
        return Ok(Value::Null);
    }
    let count: i64 = db.query_row("SELECT count(*) FROM facts WHERE workspace=?1", [ws], |r| {
        r.get(0)
    })?;
    let removed: i64 = db.query_row("SELECT removed FROM quota WHERE id=1", [], |r| r.get(0))?;
    let (mode, provider): (String, String) = db
        .query_row(
            "SELECT mode,provider FROM prefs WHERE workspace=?1",
            [ws],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or_else(|| ("auto".into(), String::new()));
    Ok(
        json!({"mode":mode,"provider":provider,"limit":limit,"bytes":bytes(&db)?,
        "count":count,"freed":freed,"removed":removed}),
    )
}

pub(super) fn request(dir: &str, ws: &str, raw: &str) -> std::result::Result<String, String> {
    let input = serde_json::from_str(raw).map_err(|_| "记忆输入格式异常")?;
    run(dir, ws, input).map(|v| v.to_string()).map_err(|e| {
        if e.downcast_ref::<rusqlite::Error>().is_some() {
            "本地记忆数据库不可用，请检查存储空间后重试".to_owned()
        } else {
            e.to_string()
        }
    })
}
