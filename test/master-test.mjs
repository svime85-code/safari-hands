// Мастер-пароль на подделке browser.*: node test/master-test.mjs
import fs from "node:fs"; import vm from "node:vm";
const tabs = new Map(); let nextId = 1, active = null; const store = {};
const mk = (url) => { const t = { id: nextId++, url, title: "T", windowId: 1, active: true }; tabs.set(t.id, t); active = t; return t; };
let listener;
const browser = {
  browserAction: { setBadgeText() {}, setTitle() {}, setIcon: async () => {} },
  runtime: { id: "me", getManifest: () => ({ version: "t" }), sendNativeMessage: async () => null, onMessage: { addListener: (f) => (listener = f) } },
  windows: { onFocusChanged: { addListener() {} }, update: async () => {} },
  storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) } },
  tabs: {
    query: async (q) => (q.active ? [active] : [...tabs.values()]), get: async (id) => tabs.get(id),
    create: async ({ url }) => mk(url), update: async (id, { url }) => { if (url) tabs.get(id).url = url; return tabs.get(id); },
    onActivated: { addListener() {} },
    onUpdated: { addListener(f) { setTimeout(() => active && f(active.id, { status: "complete" }), 1); }, removeListener() {} },
    onRemoved: { addListener() {} }, remove: async () => {},
    executeScript: async (id, o) => (o.code ? [{ result: "ПРОЧИТАЛ", code: o.code.slice(-8) }] : [null]),
  },
};
const ctx = vm.createContext({ setInterval: () => 0, browser, console, setTimeout, clearTimeout, URL, crypto: globalThis.crypto, btoa, atob, TextEncoder, Uint8Array, WebSocket: class {} });
vm.runInContext(fs.readFileSync("extension/locks.js", "utf8") + fs.readFileSync("extension/background.js", "utf8") + ";globalThis.C=COMMANDS;", ctx);
const C = ctx.C;
const pop = (type, extra = {}) => listener({ popup: true, type, tabId: active && active.id, site: active && new URL(active.url).hostname, ...extra }, { id: "me" });
const run = async (label, f) => { try { const r = await f(); console.log("✅", label, "→", JSON.stringify(r).slice(0, 110)); } catch (e) { console.log("⛔", label, "→", e.message); } };

console.log("статус:", (await pop("state")).masterSet);
await run("короткий пароль", async () => (await pop("set_master", { password: "123" })).flash);
await run("задать пароль", async () => (await pop("set_master", { password: "ОченьДлинный1" })).flash);
await run("в хранилище нет самого пароля", async () => JSON.stringify(store).includes("ОченьДлинный1") ? "УТЕЧКА!" : "только соль и хеш");
mk("https://www.gosuslugi.ru/"); await pop("allow");
await run("Госуслуги до пароля (отказ)", () => C.read_page({}));
await run("неверный пароль", async () => (await pop("unlock", { password: "не тот" })).flash);
await run("верный пароль", async () => (await pop("unlock", { password: "ОченьДлинный1" })).flash);
await pop("allow");
await run("Госуслуги после пароля", () => C.read_page({}));
await run("флаг для рук", async () => (await C.read_page({})) && "передан");
mk("https://lkfl2.nalog.ru/lkfl/"); await pop("allow");
await run("Мой налог после пароля", () => C.read_page({}));
mk("https://online.sberbank.ru/"); await pop("allow");
await run("Сбер при открытых замках (отказ навсегда)", () => C.read_page({}));
await run("открыть yookassa (отказ)", () => C.tab_open({ url: "https://yookassa.ru/" }));
await run("Убрать руки", () => C.lock());
await run("статус после", async () => { const s = await pop("state"); return { unlocked: s.unlockedUntil > 0 }; });
active = [...tabs.values()].find((t) => t.url.includes("gosuslugi")); await pop("allow");
await run("Госуслуги после «Убрать руки» (отказ)", () => C.read_page({}));
for (let i = 0; i < 5; i++) await pop("unlock", { password: "мимо" + i });
await run("6-я попытка даже с верным (пауза)", async () => (await pop("unlock", { password: "ОченьДлинный1" })).flash);
await run("смена пароля без старого (отказ)", async () => (await pop("set_master", { password: "НовыйПароль22" })).flash);
process.exit(0);
