// 建站时 write_file 必须一次输出完整的 HTML、样式和脚本，不能按短问答截断。
export function websiteTask(task: string) {
  return /网站|网页|个人主页|作品集|落地页|官网|前端页面|html|web\s*site|web\s*page|landing page|portfolio/i.test(task) &&
    /做|建|写|实现|设计|生成|制作|搭|开发|改|优化|修复|创建|build|create|design|make|write|update|fix/i.test(task);
}

// 限制的是当次生成（可能包含推理和工具参数）。台词上限只约束对话栏。
export function outputBudget(task: string, cardLimit: number, lineLimit: number, continuations = 0) {
  const max = Math.floor(cardLimit || 4096);
  const size = /(\d+(?:\.\d+)?)\s*(万|千|[kK])?\s*(字|词|行|tokens?\b)/i.exec(task);
  const writing = /写|输出|生成|续作|创作|撰|编写|编一|起草|展开|write|generate/i.test(task);
  let target = Math.max(websiteTask(task) ? 16384 : 1536, lineLimit * 2 + 512);
  if (/分析|推理|方案|调试|排查|比较|步骤|研究|工具|接入|服务|MCP|工作区|文件|调用|查询|整理|代码|程序|技能/i.test(task)) target = Math.max(target,4096);
  if (/详细|完整|长篇|长文|实现|重构|报告|逐行|脚本|项目代码|源码|全文/.test(task)) target = Math.max(target,16384);
  if (size && (writing || /回答|回复|字以内|字左右/.test(task))) {
    const amount = Number(size[1]) * (size[2] === "万" ? 10000 : size[2] ? 1000 : 1);
    const factor = size[3] === "行" ? 32 : /^token/i.test(size[3]!) ? 1 : 2;
    target = Math.max(target, Math.ceil(amount * factor) + 1024);
  } else if (writing) target = Math.max(target,4096);
  return Math.min(max, target * Math.pow(2, continuations));
}

// 给输入、工具描述和格式保留空间。原生桥的最小生成预算是 256。
export function fitOutput(target: number, available: number) {
  if (available < 256 || target < 256) throw new Error("模型窗口剩余空间不足，请缩短输入或调整模型卡");
  return Math.min(target, Math.floor(available));
}
