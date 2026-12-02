// Тест без Claude Code: node tools/run.mjs '[["tab_info"],["read_page"]]'
// Запускает мостик, ждёт расширение до 60 с, выполняет команды по очереди и печатает ответы.
import { spawn } from "node:child_process";
import path from "node:path";
const server = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "bridge", "server.mjs");
const steps = JSON.parse(process.argv[2] || '[["tab_info"]]');
const p = spawn(process.execPath, [server], { stdio: ["pipe", "pipe", "inherit"] });
let id = 0, buf = "", waiters = new Map();
p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.get(m.id)?.(m); } });
const call = (method, params) => new Promise((res) => { const n = ++id; waiters.set(n, res); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
const tool = async (name, args = {}) => (await call("tools/call", { name, arguments: args })).result;
await call("initialize", { protocolVersion: "2025-06-18" });
const until = Date.now() + 60000;
for (;;) { const r = await tool("tab_info"); if (!r.isError) break; if (Date.now() > until) { console.log("нет связи:", r.content[0].text); p.kill(); process.exit(1); } await new Promise((r) => setTimeout(r, 1000)); }
for (const [name, args] of steps) {
  const r = await tool(name, args);
  const parts = r.content.map((c) => c.type === "image" ? `[картинка ${c.mimeType}, ${Math.round(c.data.length * 0.75 / 1024)} КБ]` : c.text);
  let out = parts.join("\n");
  if (out.length > 2500) out = out.slice(0, 2500) + "\n…(обрезано)";
  console.log(`\n=== ${name} ${JSON.stringify(args || {})}${r.isError ? "  ❌" : ""}\n${out}`);
}
p.kill(); process.exit(0);
