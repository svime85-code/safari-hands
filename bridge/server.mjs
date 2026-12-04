#!/usr/bin/env node
// Мостик «Safari Hands»: MCP по stdio для Claude Code <-> WebSocket на 127.0.0.1 для расширения.
// Без зависимостей, без сети наружу, без телеметрии. Токен в логи не пишется.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.SAFARI_HANDS_PORT || 47290);
const HOST = "127.0.0.1";
const CONF_DIR = path.join(os.homedir(), ".config", "safari-hands");
const CONF_FILE = path.join(CONF_DIR, "bridge.json");
const CALL_TIMEOUT_MS = 20000;
const MAX_FRAME = 32 * 1024 * 1024; // скриншоты потом будут крупными
const VERSION = "1.1.0";

const log = (...a) => process.stderr.write("[safari-hands] " + a.join(" ") + "\n");

// ---------------- инструменты ----------------

const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const tabId = { type: "integer", description: "id вкладки из tabs_list; без него — активная" };
const ref = { type: "string", description: "ref элемента из read_page или find, например e12" };

const TOOLS = [
  { name: "tab_info", description: "Активная вкладка браузера. Если меня туда не впускали, видно только имя сайта; под замком — «закрыто замком».", inputSchema: obj() },
  { name: "tabs_list", description: "Все вкладки браузера. Полный адрес и заголовок — только у вкладок, куда меня впустили.", inputSchema: obj() },
  { name: "tab_open", description: "Открыть адрес (http/https) в новой вкладке. Эту вкладку я открыл сам — она считается впущенной. Сайты под замком не открываются.", inputSchema: obj({ url: { type: "string" }, active: { type: "boolean", description: "сделать активной (по умолчанию да)" } }, ["url"]) },
  { name: "tab_close", description: "Закрыть вкладки по id (только когда пользователь попросил). Под замком не закрывает. Вернуть — ⌘⇧T в браузере.", inputSchema: obj({ tabIds: { type: "array", items: { type: "integer" } } }, ["tabIds"]) },
  { name: "tab_switch", description: "Переключиться на вкладку.", inputSchema: obj({ tabId }, ["tabId"]) },
  { name: "navigate", description: "Открыть адрес во впущенной вкладке.", inputSchema: obj({ url: { type: "string" }, tabId }, ["url"]) },
  { name: "back_forward", description: "Назад или вперёд во впущенной вкладке.", inputSchema: obj({ direction: { type: "string", enum: ["back", "forward"] }, tabId }, ["direction"]) },
  { name: "ping", description: "Проверить, что руки живы на впущенной вкладке (без чтения страницы).", inputSchema: obj({ tabId }) },
  { name: "read_page", description: "Прочитать впущенную вкладку: заголовки, текст и список элементов с ref для click/type. Непрочитанные письма и сообщения помечены unread: true (unreadMarked — сколько).", inputSchema: obj({ tabId }) },
  { name: "find", description: "Найти на странице элементы и текст по словам.", inputSchema: obj({ query: { type: "string" }, tabId }, ["query"]) },
  { name: "click", description: "Нажать элемент по ref. Нажатие программное: упрямые сайты могут его не принять.", inputSchema: obj({ ref, tabId }, ["ref"]) },
  { name: "type", description: "Ввести текст в поле по ref. Пароли, коды, карты, паспорт — отказ, их вводит пользователь. enter=true — нажать Enter после ввода.", inputSchema: obj({ ref, text: { type: "string" }, append: { type: "boolean" }, enter: { type: "boolean" }, tabId }, ["ref", "text"]) },
  { name: "click_text", description: "Нажать по видимому тексту (для «кнопок», сделанных простым текстом: вкладки разделов, «Медкарта»). nth — какое по счёту совпадение, если их несколько. Кнопки оплаты не жмёт.", inputSchema: obj({ text: { type: "string" }, nth: { type: "integer" }, tabId }, ["text"]) },
  { name: "upload", description: "Прикрепить файлы к полю файла или зоне загрузки (ref из read_page → fileInputs или elements). Файлы берутся ТОЛЬКО из папки ~/Downloads/SafariHands, указываются по имени. До 5 файлов, до 10 МБ каждый. Отправлять письмо/сообщение с файлом — только после «да» пользователя.", inputSchema: obj({ ref, text: { type: "string", description: "вместо ref: видимый текст зоны загрузки («Перетащите файл сюда»)" }, files: { type: "array", items: { type: "string" }, description: "имена файлов в ~/Downloads/SafariHands" }, tabId }, ["files"]) },
  { name: "scroll", description: "Прокрутить: direction down/up/top/bottom или к элементу ref.", inputSchema: obj({ direction: { type: "string", enum: ["down", "up", "top", "bottom"] }, ref, tabId }) },
  { name: "screenshot", description: "Снимок видимой части активной впущенной вкладки.", inputSchema: obj() },
  { name: "lock", description: "Убрать руки: закрыть себе доступ ко всем вкладкам (как кнопка «Убрать руки»). Впустить обратно может только пользователь сам.", inputSchema: obj() },
];
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

// ---------------- файлы для прикрепления: только из одной папки ----------------

const OUTBOX = path.join(os.homedir(), "Downloads", "SafariHands");
const MAX_FILE = 10 * 1024 * 1024;
const MIME = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  heic: "image/heic", txt: "text/plain", csv: "text/csv", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", zip: "application/zip", mp4: "video/mp4", mov: "video/quicktime" };
try { fs.mkdirSync(OUTBOX, { recursive: true }); } catch {}

function loadOutboxFiles(names) {
  if (!Array.isArray(names) || !names.length || names.length > 5) throw new Error("укажи от 1 до 5 имён файлов из ~/Downloads/SafariHands");
  // сама папка должна быть настоящей папкой, а не ярлыком (иначе её можно подменить ссылкой на ~/.ssh)
  const ost = fs.lstatSync(OUTBOX);
  if (!ost.isDirectory() || ost.isSymbolicLink()) throw new Error("~/Downloads/SafariHands — не обычная папка, отказ");
  return names.map((name) => {
    if (typeof name !== "string" || !name || name.includes("/") || name.includes("\\") || name.startsWith(".") || name.includes("\0")) {
      throw new Error("нужно просто имя файла из ~/Downloads/SafariHands: " + name);
    }
    const full = path.join(OUTBOX, name);
    let fd;
    try { fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
    catch (e) { throw new Error(e.code === "ELOOP" ? "это ярлык, а не файл: " + name : "нет файла в ~/Downloads/SafariHands: " + name); }
    try {
      const st = fs.fstatSync(fd);      // проверяем уже открытый файл — подменить его после проверки нельзя
      if (!st.isFile()) throw new Error("это не файл: " + name);
      if (st.size > MAX_FILE) throw new Error("файл больше 10 МБ: " + name);
      const buf = Buffer.alloc(st.size);
      fs.readSync(fd, buf, 0, st.size, 0);
      const ext = path.extname(name).slice(1).toLowerCase();
      return { name, mime: MIME[ext] || "application/octet-stream", b64: buf.toString("base64") };
    } finally { fs.closeSync(fd); }
  });
}

// ---------------- WebSocket-сервер (RFC 6455, минимально) ----------------

let extBrowser = "Safari"; // какой браузер на связи — для понятных сообщений
let token = null;          // новый на каждый захват Safari
let ext = null;
let pinnedOrigin = null;   // Origin нашего расширения — запоминаем при первом верном токене          // текущее подключённое расширение
let listening = false;
// Мостик держит Safari только пока чат работает: берёт на первой команде,
// после 15 минут без команд отпускает — Safari свободен для другого чата.
const IDLE_MS = Number(process.env.SAFARI_HANDS_IDLE_MIN || 15) * 60000;
let idleTimer = null;
let idleUntil = 0;
let nextId = 1;
const pending = new Map(); // id -> {resolve, reject, timer}

function sameToken(a) {
  if (typeof a !== "string" || !token) return false;
  const x = Buffer.from(a), y = Buffer.from(token);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function wsSend(sock, obj) {
  const data = Buffer.from(JSON.stringify(obj), "utf8");
  let header;
  if (data.length < 126) header = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(data.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
  sock.write(Buffer.concat([header, data]));
}

function wsClose(sock) {
  try { sock.write(Buffer.from([0x88, 0])); } catch {}
  sock.destroy();
}

// Разбирает кадры клиента. Клиент обязан маскировать кадры.
function makeParser(sock, onText, limit = () => MAX_FRAME) {
  let buf = Buffer.alloc(0);
  let parts = [];
  let partsLen = 0;
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > limit() + 16) return wsClose(sock);   // до входа — не больше 64 КБ
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; const big = buf.readBigUInt64BE(2); if (big > BigInt(MAX_FRAME)) return wsClose(sock); len = Number(big); off = 10; }
      if (!masked || len > MAX_FRAME) return wsClose(sock);
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (op === 0x8) return wsClose(sock);
      if (op === 0x9) { // ping -> pong
        const h = Buffer.from([0x8a, payload.length]);
        if (payload.length < 126) sock.write(Buffer.concat([h, payload]));
        continue;
      }
      if (op === 0xa) continue;
      if (op === 0x1 || op === 0x0) {
        parts.push(payload);
        partsLen += payload.length;
        if (partsLen > limit()) return wsClose(sock);
        if (fin) {
          const text = Buffer.concat(parts).toString("utf8");
          parts = []; partsLen = 0;
          onText(text);
        }
        continue;
      }
      return wsClose(sock); // бинарные и прочие кадры не принимаем
    }
  };
}

const server = http.createServer((req, res) => {
  res.writeHead(404);
  res.end();
});

server.on("upgrade", (req, sock) => {
  const origin = String(req.headers.origin || "");
  const key = req.headers["sec-websocket-key"];
  const remote = sock.remoteAddress;
  // Только локальные подключения и только от расширения (Safari или Firefox).
  // Origin запоминаем, но после переустановки расширения браузер выдаёт новый — тогда пускаем по верному токену и запоминаем заново.
  const extOrigin = origin.startsWith("safari-web-extension://") || origin.startsWith("moz-extension://");
  if (!(remote === "127.0.0.1" || remote === "::ffff:127.0.0.1") || !extOrigin || !key) {
    log("отказ: чужое подключение", "origin=" + (origin || "-"));
    sock.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  sock.setNoDelay(true);

  let authed = false;
  const helloTimer = setTimeout(() => { if (!authed) wsClose(sock); }, 5000);

  sock.on("data", makeParser(sock, (text) => {
    let msg;
    try { msg = JSON.parse(text); } catch { return wsClose(sock); }
    if (!authed) {
      if (msg.type !== "hello" || !sameToken(msg.token)) {
        log("отказ: неверный токен");
        return wsClose(sock);
      }
      authed = true;
      if (pinnedOrigin && origin !== pinnedOrigin) log("расширение с новым Origin (переустановка?) — пускаю по токену");
      pinnedOrigin = origin;
      clearTimeout(helloTimer);
      if (ext && ext !== sock) wsClose(ext); // новое подключение сменяет старое
      ext = sock;
      if (msg.browser === "Safari" || msg.browser === "Firefox") extBrowser = msg.browser;
      wsSend(sock, { type: "welcome", version: VERSION });
      log("расширение на связи, версия", String(msg.version || "?"));
      return;
    }
    // пользователь нажал «Убрать руки» в окошке расширения — отпускаем Safari сразу, не ждём 15 минут: пусть берёт другой чат.
    if (msg.type === "release") {
      log("пользователь отпустил Safari — отпускаю для других чатов");
      try { wsSend(sock, { type: "released" }); } catch {}
      setTimeout(release, 100);
      return;
    }
    if (msg.type === "result" && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
    }
  }, () => (authed ? MAX_FRAME : 64 * 1024)));

  const gone = () => {
    clearTimeout(helloTimer);
    if (ext === sock) {
      ext = null;
      log("расширение отключилось");
    }
  };
  sock.on("close", gone);
  sock.on("error", gone);
});

// Сколько ещё держит Safari другой чат (читаем только время из его файла, не токен).
function otherBusyMinutes() {
  try {
    const c = JSON.parse(fs.readFileSync(CONF_FILE, "utf8"));
    if (c.pid && c.pid !== process.pid && c.idleUntil) return Math.max(1, Math.ceil((c.idleUntil - Date.now()) / 60000));
  } catch {}
  return null;
}

function acquire() {
  if (listening) return Promise.resolve();
  token = crypto.randomBytes(32).toString("hex");
  return new Promise((resolve, reject) => {
    const onErr = (e) => { server.off("listening", onOk); reject(e); };
    const onOk = () => { server.off("error", onErr); resolve(); };
    server.once("error", onErr);
    server.once("listening", onOk);
    server.listen(PORT, HOST);
  }).then(() => {
    listening = true;
    touch();
    log(`взял Safari, слушаю ${HOST}:${PORT}`);
  }, (e) => {
    token = null;
    if (e.code === "EADDRINUSE") {
      const m = otherBusyMinutes();
      throw new Error(extBrowser + " занят другим чатом" + (m ? `, освободится примерно через ${m} мин простоя` : "") + ". Освободить сразу: пользователь нажимает в окошке расширения «Убрать руки», потом снова «Впустить».");
    }
    throw new Error("мостик не смог запуститься: " + e.code);
  });
}

function touch() {
  clearTimeout(idleTimer);
  idleUntil = Date.now() + IDLE_MS;
  idleTimer = setTimeout(release, IDLE_MS);
  writeConf();
}

function release() {
  if (!listening) return;
  log(`${IDLE_MS / 60000} мин без команд — отпускаю Safari`);
  for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error("мостик отпустил " + extBrowser)); }
  pending.clear();
  if (ext) wsClose(ext);
  ext = null;
  pinnedOrigin = null;
  server.close();
  listening = false;
  token = null;
  removeConf();
}

async function callExtension(cmd, args) {
  await acquire();
  // расширение подключается само (опрашивает раз в ≤10 с) — ждём до 15 с
  for (let i = 0; !ext && i < 60; i++) await new Promise((r) => setTimeout(r, 250));
  if (!ext) throw new Error("браузер не на связи: открой Safari или Firefox и проверь, что расширение «Safari Hands» включено");
  touch();
  const id = nextId++;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(extBrowser + " не ответил за 20 с")); }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      wsSend(ext, { type: "call", id, cmd, args });
    });
  } finally { if (listening) touch(); }
}

// ---------------- файл с портом и токеном ----------------

function writeConf() {
  fs.mkdirSync(CONF_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(CONF_DIR, 0o700);
  const tmp = CONF_FILE + "." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify({ port: PORT, token, pid: process.pid, idleUntil }), { mode: 0o600 });
  fs.renameSync(tmp, CONF_FILE);
}

function removeConf() {
  try {
    const c = JSON.parse(fs.readFileSync(CONF_FILE, "utf8"));
    if (c.pid === process.pid) fs.unlinkSync(CONF_FILE);
  } catch {}
}

server.on("error", (e) => { if (e.code !== "EADDRINUSE") log("ошибка сервера", e.code); });

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { removeConf(); process.exit(0); });
process.on("exit", removeConf);

// ---------------- MCP по stdio (JSON-RPC, по строке на сообщение) ----------------

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function replyError(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  switch (method) {
    case "initialize":
      return reply(id, {
        protocolVersion: (params && params.protocolVersion) || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "safari-hands", version: VERSION },
        instructions: "Руки Claude в браузере пользователя (Safari или Firefox). Госсайты (Госуслуги, налоги) открывает только сам пользователь мастер-паролем на 30 минут; банки, платёжки и менеджеры паролей закрыты навсегда. Кнопки оплаты руки не жмут. Письма и обращения отправлять только после «да» пользователя в чате. Safari берётся на первой команде и сам отпускается через 15 минут без команд — тогда им может пользоваться другой чат.",
      });
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: TOOLS });
    case "tools/call": {
      const name = params && params.name;
      if (!TOOL_NAMES.has(name)) return replyError(id, -32602, "нет такого инструмента: " + name);
      try {
        let args = (params && params.arguments) || {};
        if (name === "upload") args = { ...args, files: loadOutboxFiles(args.files) };
        const result = await callExtension(name, args);
        if (result && typeof result.__image === "string") {
          const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(result.__image);
          if (!m) throw new Error("снимок пришёл испорченным");
          const { __image, ...rest } = result;
          return reply(id, { content: [{ type: "image", mimeType: m[1], data: m[2] }, { type: "text", text: JSON.stringify(rest) }] });
        }
        return reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (e) {
        return reply(id, { content: [{ type: "text", text: String(e.message || e) }], isError: true });
      }
    }
    default:
      if (isRequest) return replyError(id, -32601, "метод не поддерживается: " + method);
  }
}

let inBuf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  inBuf += chunk;
  let i;
  while ((i = inBuf.indexOf("\n")) >= 0) {
    const line = inBuf.slice(0, i).trim();
    inBuf = inBuf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { replyError(null, -32700, "parse error"); continue; }
    handle(msg).catch((e) => log("ошибка обработки", String(e && e.message)));
  }
});
process.stdin.on("end", () => { removeConf(); process.exit(0); });
