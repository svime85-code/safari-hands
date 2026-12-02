// Проверка ворот без Safari: подменяем browser.* и гоняем background.js.
import fs from "node:fs"; import vm from "node:vm";
const tabs = new Map(); let nextId = 1, active = null;
const mk = (url) => { const t = { id: nextId++, url, title: "T " + url, windowId: 1, active: true }; tabs.set(t.id, t); active = t; return t; };
const listeners = { msg: null };
const browser = {
  browserAction: { setBadgeText() {}, setTitle() {}, setIcon: async () => {} },
  runtime: { id: "me", getManifest: () => ({ version: "t" }), sendNativeMessage: async () => null, onMessage: { addListener: (f) => (listeners.msg = f) } },
  windows: { onFocusChanged: { addListener() {} }, update: async () => {} },
  storage: { local: { get: async () => ({}), set: async () => {} } },
  tabs: {
    query: async (q) => q.active ? [active] : [...tabs.values()],
    get: async (id) => tabs.get(id),
    create: async ({ url }) => mk(url),
    update: async (id, { url }) => { if (url) tabs.get(id).url = url; return tabs.get(id); },
    onActivated: { addListener() {} },
    onUpdated: { addListener(f) { setTimeout(() => active && f(active.id, { status: "complete" }), 1); }, removeListener() {} },
    onRemoved: { addListener() {} },
    executeScript: async (id, o) => (o && o.code ? [{ result: "ПРОЧИТАЛ" }] : [null]),
  },
};
const ctx = vm.createContext({ setInterval: () => 0, browser, console, setTimeout, clearTimeout, URL, crypto: globalThis.crypto, btoa, atob, TextEncoder, Uint8Array, WebSocket: class {} });
vm.runInContext(fs.readFileSync("extension/locks.js", "utf8") + fs.readFileSync("extension/background.js", "utf8") + ";globalThis.C=COMMANDS;", ctx);
const C = ctx.C;
const popup = (type) => listeners.msg({ popup: true, type, tabId: active.id, site: new URL(active.url).hostname }, { id: "me" });
const run = async (label, f) => { try { const r = await f(); console.log("✅", label, "→", JSON.stringify(r).slice(0, 90)); } catch (e) { console.log("⛔", label, "→", e.message); } };

await run("сам открыл example.com и читаю", async () => { await C.tab_open({ url: "https://example.com/" }); return C.read_page({}); });
await run("сам открыл Gmail и читаю (должен быть отказ)", async () => { await C.tab_open({ url: "https://mail.google.com/mail/u/0/" }); return C.read_page({}); });
await run("пользователь впустил на Gmail, читаю", async () => { await popup("allow"); return C.read_page({}); });
await run("пользователь впустил на обычной вкладке, я увёл её в Яндекс.Почту (отказ)", async () => { mk("https://example.org/"); await popup("allow"); await C.navigate({ url: "https://mail.yandex.ru/" }); return C.read_page({}); });
await run("вкладка Сбера (замок)", async () => { mk("https://online.sberbank.ru/"); await popup("allow"); return C.read_page({}); });
await run("lock, потом читаю Gmail (отказ)", async () => { active = [...tabs.values()].find((t) => t.url.includes("google")); await C.lock(); return C.read_page({}); });
await run("«Впустить» на сменившуюся вкладку (отказ)", async () => { const a = mk("https://example.net/"); const r = await listeners.msg({ popup: true, type: "allow", tabId: 999, site: "example.net" }, { id: "me" }); return r.flash || "впустил?!"; });
await run("закрыть вкладку, куда не впускали (отказ)", async () => { const t = mk("https://news.example/"); return C.tab_close({ tabIds: [t.id] }); });
await run("вкладка с пустым адресом (отказ)", async () => { const t = mk(""); return C.read_page({ tabId: t.id }); });
process.exit(0);
