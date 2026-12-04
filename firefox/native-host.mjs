#!/usr/bin/env node
// Native messaging хост для Firefox — замена приложения-контейнера Safari.
// Умеет ровно одно: на {cmd: "bridge"} отдать расширению порт и токен мостика
// из ~/.config/safari-hands/bridge.json. Токен никуда не пишется.
// Протокол Firefox: 4 байта длины (little-endian) + JSON, в обе стороны.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FILE = path.join(os.homedir(), ".config", "safari-hands", "bridge.json");

function readBridge() {
  try {
    const obj = JSON.parse(fs.readFileSync(FILE, "utf8"));
    const port = obj.port, token = obj.token;
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    if (typeof token !== "string" || !/^[0-9a-f]{64}$/i.test(token)) return null;
    return { port, token };
  } catch {
    return null;
  }
}

function reply(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (len > 4096) { reply({ error: "слишком длинное сообщение" }); process.exit(1); }
    if (buf.length < 4 + len) break;
    const text = buf.subarray(4, 4 + len).toString("utf8");
    buf = buf.subarray(4 + len);
    let msg = null;
    try { msg = JSON.parse(text); } catch {}
    if (msg && msg.cmd === "bridge") reply(readBridge() || { error: "нет мостика" });
    else reply({ error: "неизвестная команда" });
  }
});
process.stdin.on("end", () => process.exit(0));
