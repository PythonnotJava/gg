use std::{env, fs, path::Path};

fn visit(root: &Path, dir: &Path, code: &mut String) {
    for entry in fs::read_dir(dir).unwrap() {
        let item = entry.unwrap();
        let path = item.path();
        if item.file_type().unwrap().is_dir() {
            visit(root, &path, code);
        } else if item.file_type().unwrap().is_file() {
            let key = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            code.push_str(&format!("\"live2d/{key}\" => Some(&include_bytes!({path:?})[..]),\n"));
        }
    }
}
fn main() {
    let root = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../assets/live2d");
    let mut code = String::from("fn bundled(key:&str)->Option<&'static [u8]> { match key {\n");
    if matches!(env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("windows" | "android")) {
        println!("cargo:rerun-if-changed={}", root.display());
        visit(&root, &root, &mut code);
    }
    code.push_str("_ => None } }\n");
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("bundled.rs"), code).unwrap();
}
