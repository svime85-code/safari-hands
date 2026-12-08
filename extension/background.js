// Фон расширения: держит связь с мостиком на 127.0.0.1 и выполняет команды.
// Порт и токен мостика берём через своё приложение (native messaging) — в коде их нет.
//
// Три ворот на каждую команду со страницей:
//   1) вкладка в списке «впущенных» (пользователь нажал «Впустить», или вкладку открыл сам Claude);
//   2) адрес не под замком (locks.js);
//   3) браузер сам дал доступ к сайту (иначе executeScript не сработает).
"use strict";

// Firefox (есть getBrowserInfo) или Safari — от этого зависят имя native-хоста и надписи.
const IS_FIREFOX = typeof browser.runtime.getBrowserInfo === "function";
const BR = IS_FIREFOX ? "Firefox" : "Safari";

const state = {
  ws: null,
  bridge: null,          // {port, token} — только в памяти
  status: "нет мостика",
  retry: 2000,
  allowed: null,         // id вкладки -> {by: "user"|"self", site}; после перезапуска пусто
};

// Список впущенных: при любом изменении перекрашиваем значок расширения.
class AllowedMap extends Map {
  set(k, v) { super.set(k, v); refreshIcon(); return this; }
  delete(k) { const r = super.delete(k); refreshIcon(); return r; }
  clear() { super.clear(); refreshIcon(); }
}
state.allowed = new AllowedMap();

// Значок «H»: синий — Claude впущен на вкладку, которая сейчас открыта; бледный — нет.
const ICON_ON = "images/tb-on-32.png";
const ICON_OFF = "images/tb-off-32.png";
// Красим значок и для каждой вкладки (tabId), и общий — по вкладке, что сейчас перед глазами.
async function refreshIcon() {
  try {
    const tabs = await browser.tabs.query({});
    for (const t of tabs) {
      const on = isAllowed(t) && !locked(t.url);
      try { await browser.browserAction.setIcon({ tabId: t.id, path: on ? ICON_ON : ICON_OFF }); } catch (e) {}
    }
    let [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) [tab] = tabs.filter((t) => t.active);
    const on = !!(tab && isAllowed(tab) && !locked(tab.url));
    await browser.browserAction.setIcon({ path: on ? ICON_ON : ICON_OFF });
  } catch (e) {}
}

const DEFAULT_NAME = "Claude";
async function myName() {
  const { name } = await browser.storage.local.get("name");
  return (name || DEFAULT_NAME).trim() || DEFAULT_NAME;
}

// ---------- мастер-пароль ----------
// Хранится только соль и хеш PBKDF2-SHA256. Открыть замки можно ТОЛЬКО из окошка «H»
// (сообщение без вкладки-отправителя) — у мостика и у страниц такой команды нет.
const UNLOCK_MINUTES = 30;
const PBKDF2_ITER = 600000;
const master = { until: 0, timer: null };

function isUnlocked() { return Date.now() < master.until; }
function locked(url) { return urlLocked(url, isUnlocked()); }

// Значок на кнопке расширения: пока госзамки открыты — «🔓», чтобы пользователь видел это всегда.
function badge() {
  try {
    browser.browserAction.setBadgeText({ text: isUnlocked() ? "🔓" : "" });
    browser.browserAction.setTitle({ title: isUnlocked() ? "Claude: госзамки ОТКРЫТЫ" : "Claude" });
  } catch (e) {}
  refreshIcon();
}

function relock() {
  master.until = 0;
  if (master.timer) { clearTimeout(master.timer); master.timer = null; }
  badge();
}

// Мак уснул (часы прыгнули больше чем на 90 с) — запираем госзамки.
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastTick > 90000 && isUnlocked()) relock();
  lastTick = now;
}, 30000);

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function hashPassword(password, saltBytes, iter) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, key, 256);
  return b64(bits);
}

async function masterIsSet() {
  const { mp } = await browser.storage.local.get("mp");
  return !!(mp && mp.hash);
}

async function setMaster(password, current) {
  if (typeof password !== "string" || password.length < 8) throw new Error("мастер-пароль — не короче 8 знаков");
  if (await masterIsSet()) {
    if (!(await checkMaster(current))) throw new Error("старый мастер-пароль неверный");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt, PBKDF2_ITER);
  await browser.storage.local.set({ mp: { salt: b64(salt), hash, iter: PBKDF2_ITER } });
}

async function checkMaster(password) {
  const { mp } = await browser.storage.local.get("mp");
  if (!mp || typeof password !== "string") return false;
  const h = await hashPassword(password, unb64(mp.salt), mp.iter);
  // сравнение без раннего выхода
  if (h.length !== mp.hash.length) return false;
  let d = 0;
  for (let i = 0; i < h.length; i++) d |= h.charCodeAt(i) ^ mp.hash.charCodeAt(i);
  return d === 0;
}

// Счётчик ошибок хранится на диске (переживает перезапуск); пауза растёт: 5, 10, 20, 40… минут.
async function unlock(password) {
  const { mpGuard } = await browser.storage.local.get("mpGuard");
  const g = mpGuard || { fails: 0, rounds: 0, blockedUntil: 0 };
  if (Date.now() < g.blockedUntil) {
    throw new Error(`много неверных попыток — подожди ${Math.ceil((g.blockedUntil - Date.now()) / 60000)} мин`);
  }
  if (!(await checkMaster(password))) {
    g.fails++;
    if (g.fails >= 5) { g.blockedUntil = Date.now() + 5 * 60000 * Math.pow(2, g.rounds); g.rounds++; g.fails = 0; }
    await browser.storage.local.set({ mpGuard: g });
    throw new Error("неверный мастер-пароль");
  }
  await browser.storage.local.set({ mpGuard: { fails: 0, rounds: 0, blockedUntil: 0 } });
  master.until = Date.now() + UNLOCK_MINUTES * 60000;
  if (master.timer) clearTimeout(master.timer);
  master.timer = setTimeout(relock, UNLOCK_MINUTES * 60000);
  lastTick = Date.now();
  badge();
}

// ---------- вкладки и ворота ----------

function hostOf(url) {
  try { return new URL(url).hostname; } catch (e) { return ""; }
}

function isWebUrl(url) {
  try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:"; } catch (e) { return false; }
}

// Можно ли Claude на эту вкладку сейчас. Почта — только если пользователь впустил именно на этом сайте.
function isAllowed(tab) {
  const a = state.allowed.get(tab.id);
  if (!a) return false;
  if (mailUrl(tab.url)) return a.by === "user" && a.site === hostOf(tab.url);
  return true;
}

// Что Claude видит про вкладку. Не впущенная — только имя сайта.
function describeTab(tab) {
  const d = { tabId: tab.id, active: !!tab.active };
  if (locked(tab.url)) return Object.assign(d, { locked: true, title: "🔒 закрыто замком" });
  if (isAllowed(tab)) return Object.assign(d, { allowed: true, title: tab.title || "", url: tab.url || "" });
  return Object.assign(d, { allowed: false, site: hostOf(tab.url) || "(пусто)" });
}

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error("нет активной вкладки");
  return tab;
}

async function getTab(tabId) {
  if (tabId === undefined || tabId === null) return activeTab();
  try { return await browser.tabs.get(Number(tabId)); } catch (e) { throw new Error("нет вкладки " + tabId); }
}

async function gate(tab) {
  if (locked(tab.url)) {
    throw new Error(lockKind(tab.url) === "gov"
      ? "🔒 госсайт под замком: открыть может только пользователь мастер-паролем в окошке расширения"
      : "🔒 этот сайт закрыт навсегда (банки, платёжки, пароли)");
  }
  if (state.allowed.has(tab.id) && !isAllowed(tab)) {
    throw new Error(`это почта (${hostOf(tab.url)}): сюда меня впускает только пользователь сам — значок расширения → «Впустить ${await myName()} на эту вкладку»`);
  }
  if (!isAllowed(tab)) {
    throw new Error(`меня не впускали на эту вкладку (${hostOf(tab.url) || "пусто"}). нажми значок расширения → «Впустить ${await myName()} на эту вкладку»`);
  }
}

function checkUrl(url) {
  if (!isWebUrl(url)) throw new Error("открываю только адреса http:// и https://");
  if (locked(url)) throw new Error(lockKind(url) === "gov" ? "🔒 госсайт под замком: открыть может только пользователь мастер-паролем" : "🔒 этот сайт закрыт навсегда (банки, платёжки, пароли)");
}

function waitLoaded(tabId, ms = 15000) {
  return new Promise((resolve) => {
    const done = () => { browser.tabs.onUpdated.removeListener(onUpd); clearTimeout(t); resolve(); };
    const onUpd = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const t = setTimeout(done, ms);
    browser.tabs.onUpdated.addListener(onUpd);
  });
}

// Вставить руки на страницу и передать команду.
async function onPage(tab, cmd, args) {
  await gate(tab);
  const PAGE_CMDS = ["ping", "read_page", "find", "click", "click_text", "type", "scroll", "upload", "survey"];
  if (!PAGE_CMDS.includes(cmd)) throw new Error("нет такой команды на странице: " + cmd);
  let res;
  try {
    // runAt document_end: руки ждут только готовый DOM, а не всю загрузку (Firefox по умолчанию ждёт картинки и рекламу).
    await browser.tabs.executeScript(tab.id, { file: "locks.js", runAt: "document_end" });
    await browser.tabs.executeScript(tab.id, { file: "content.js", runAt: "document_end" });
    // В код идут только имя команды из списка выше и JSON с данными — чужой JS сюда не попадает.
    // Страница сама сверяет: тот ли это сайт, что мы проверили (защита от гонки «перешёл на почту
    // между проверкой и командой»), и пущена ли почта именно пользователем на этом сайте.
    const a = state.allowed.get(tab.id);
    const ctx = { host: hostOf(tab.url), unlocked: isUnlocked(), mailHost: a && a.by === "user" ? a.site : "" };
    res = await browser.tabs.executeScript(tab.id, { code: `window.__handsRun(${JSON.stringify(cmd)}, ${JSON.stringify(args || {})}, ${JSON.stringify(ctx)});`, runAt: "document_end" });
  } catch (e) {
    throw new Error(`${BR} не пускает меня на ${hostOf(tab.url)}: нажми значок расширения на этой вкладке (${String(e.message || e)})`);
  }
  const r = Array.isArray(res) ? res[0] : res;
  if (!r) throw new Error("страница не ответила");
  if (r.error) throw new Error(r.error);
  return r.result;
}

// ---------- память сайтов ----------
// Памятка — устройство сайта (подписи полей и управляющих кнопок), чтобы чат не искал их каждый раз.
// Пишется только по кнопке пользователя «Запомнить этот сайт», хранится в браузере (storage.local),
// никуда не отправляется. Текста страниц и переписки в ней нет.
async function getMemos() {
  const { memos } = await browser.storage.local.get("memos");
  return memos && typeof memos === "object" ? memos : {};
}
async function memoFor(url) {
  const host = hostOf(url);
  return host ? (await getMemos())[host] || null : null;
}
async function withMemo(tab, result) {
  const m = await memoFor(tab.url);
  if (m && result && typeof result === "object") {
    result.memo = { note: "памятка этого сайта (запомнил пользователь): ищи эти поля и кнопки по имени через find",
      fields: m.fields, buttons: m.buttons };
  }
  return result;
}

async function rememberTab(tab) {
  if (locked(tab.url)) return "✗ Сайты под замком не запоминаю";
  if (!isAllowed(tab)) return "✗ Сначала впусти меня на эту вкладку — тогда смогу её осмотреть";
  try {
    const sv = await onPage(tab, "survey", {});
    const memos = await getMemos();
    memos[hostOf(tab.url)] = { fields: sv.fields, buttons: sv.buttons, saved: Date.now() };
    await browser.storage.local.set({ memos });
    return `✓ Запомнил ${hostOf(tab.url)}: полей ${sv.fields.length}, кнопок ${sv.buttons.length}`;
  } catch (e) { return "✗ Не вышло: " + e.message; }
}

// ---------- команды ----------

const COMMANDS = {
  async tab_info() {
    return describeTab(await activeTab());
  },

  async tabs_list() {
    const tabs = await browser.tabs.query({});
    return tabs.map(describeTab);
  },

  async tab_open({ url, active }) {
    checkUrl(url);
    const tab = await browser.tabs.create({ url, active: active !== false });
    state.allowed.set(tab.id, { by: "self", site: hostOf(url) }); // свою вкладку Claude открыл сам (на почту это не действует — см. gate)
    await waitLoaded(tab.id);
    return describeTab(await browser.tabs.get(tab.id));
  },

  async tab_close({ tabIds }) {
    const ids = (Array.isArray(tabIds) ? tabIds : [tabIds]).map(Number);
    const done = [];
    for (const id of ids) {
      const tab = await getTab(id);
      if (locked(tab.url)) throw new Error("🔒 вкладку под замком не закрываю");
      if (!isAllowed(tab)) throw new Error(`вкладку ${hostOf(tab.url) || tab.id} не закрываю: меня туда не впускали`);
      done.push(hostOf(tab.url) || "(пусто)");
    }
    await browser.tabs.remove(ids);
    ids.forEach((id) => state.allowed.delete(id));
    return { closed: done };
  },

  async tab_switch({ tabId }) {
    const tab = await getTab(tabId);
    await browser.tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
    return describeTab(await browser.tabs.get(tab.id));
  },

  async navigate({ url, tabId }) {
    const tab = await getTab(tabId);
    await gate(tab);
    checkUrl(url);
    await browser.tabs.update(tab.id, { url });
    await waitLoaded(tab.id);
    return describeTab(await browser.tabs.get(tab.id));
  },

  async back_forward({ direction, tabId }) {
    const tab = await getTab(tabId);
    await gate(tab);
    if (direction === "forward") await browser.tabs.goForward(tab.id);
    else await browser.tabs.goBack(tab.id);
    await waitLoaded(tab.id, 8000);
    const now = await browser.tabs.get(tab.id);
    return describeTab(now);
  },

  async ping({ tabId }) { return onPage(await getTab(tabId), "ping", {}); },
  async read_page({ tabId }) { const t = await getTab(tabId); return withMemo(t, await onPage(t, "read_page", {})); },
  async find({ tabId, query }) { return onPage(await getTab(tabId), "find", { query }); },
  async click({ tabId, ref }) { return onPage(await getTab(tabId), "click", { ref }); },
  async upload({ tabId, ref, text, files }) {
    // файлы уже проверены мостиком (папка «Загрузки/SafariHands», размер); здесь — ещё раз размер
    const total = (files || []).reduce((n, f) => n + String(f.b64 || "").length, 0);
    if (!files || !files.length || files.length > 5 || total > 20 * 1024 * 1024) throw new Error("файлов нет или слишком много/тяжело");
    if (!ref && !text) throw new Error("нужен ref или text — куда прикреплять");
    return onPage(await getTab(tabId), "upload", { ref, text, files });
  },
  async click_text({ tabId, text, nth }) { return onPage(await getTab(tabId), "click_text", { text, nth }); },
  async type({ tabId, ref, text, append, enter }) { return onPage(await getTab(tabId), "type", { ref, text, append, enter }); },
  async scroll({ tabId, direction, ref }) { return onPage(await getTab(tabId), "scroll", { direction, ref }); },

  async screenshot() {
    const tab = await activeTab();
    await gate(tab);
    const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 70 });
    const after = await activeTab();
    if (after.id !== tab.id || after.url !== tab.url || locked(after.url) || !isAllowed(after)) {
      throw new Error("пока снимал, вкладка сменилась — снимок выброшен, повтори");
    }
    return { __image: dataUrl, tab: describeTab(tab) };
  },

  async lock() {
    lockAll();
    return { locked: true, message: "руки убраны: доступа нет ни к одной вкладке" };
  },
};

function lockAll() {
  state.allowed.clear();
  relock();
}

browser.tabs.onRemoved.addListener((tabId) => state.allowed.delete(tabId));
browser.tabs.onActivated.addListener(() => refreshIcon());
browser.tabs.onUpdated.addListener((id, ch) => { if (ch.url || ch.status) refreshIcon(); });
try { browser.windows.onFocusChanged.addListener(() => refreshIcon()); } catch (e) {}

async function runCommand(cmd, args) {
  const fn = COMMANDS[cmd];
  if (!fn) throw new Error("нет такой команды: " + cmd);
  return await fn(args || {});
}

// ---------- связь с мостиком ----------

// Firefox зовёт native-хост по имени из манифеста хоста (firefox/install.sh),
// в Safari имя игнорируется — сообщение идёт в приложение-контейнер.
const NATIVE_HOST = IS_FIREFOX ? "safari_hands" : "org.example.safari-hands";

async function askBridgeFromApp() {
  // Ответ приложения бывает, что не приходит никогда — ждём не дольше 5 с, иначе связь залипает навсегда.
  const resp = await Promise.race([
    browser.runtime.sendNativeMessage(NATIVE_HOST, { cmd: "bridge" }),
    new Promise((_, rej) => setTimeout(() => rej(new Error("нет ответа за 5 с")), 5000)),
  ]);
  if (!resp || !resp.port || !resp.token) { if (resp && resp.error && resp.error !== "нет мостика") throw new Error(resp.error); return null; }
  return { port: resp.port, token: resp.token };
}

let reconnectTimer = null;
function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, state.retry);
  state.retry = Math.min(state.retry * 2, 10000); // не чаще раза в 10 с, когда мостика нет
}

let connecting = false, connectingSince = 0;
async function connect() {
  if (state.ws || (connecting && Date.now() - connectingSince < 15000)) return;
  connecting = true; connectingSince = Date.now();
  try { state.bridge = await askBridgeFromApp(); state.why = state.bridge ? "" : "мостик не запущен"; }
  catch (e) { state.bridge = null; state.why = "приложение не ответило: " + ((e && e.message) || e); }
  connecting = false;
  if (!state.bridge) {
    state.status = "нет мостика";
    return scheduleReconnect();
  }

  const ws = new WebSocket(`ws://127.0.0.1:${state.bridge.port}/`);
  state.ws = ws;
  state.why = "подключаюсь к мостику";
  state.lastSeen = Date.now();
  let ok = false;
  // Сторож: не дождались «welcome» за 8 с — бросаем попытку (раньше зависшая попытка навсегда блокировала переподключение).
  setTimeout(() => {
    if (!ok && state.ws === ws) { state.why = "мостик не ответил"; try { ws.close(); } catch (e) {} drop(ws); }
  }, 8000);

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "hello", token: state.bridge.token, version: browser.runtime.getManifest().version, browser: BR }));
  };

  ws.onmessage = async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    state.lastSeen = Date.now();
    if (msg.type === "released") { if (state.onReleased) state.onReleased(); return; }
    if (msg.type === "welcome") {
      ok = true;
      state.why = "";
      state.retry = 2000;
      state.status = "на связи";
      return;
    }
    if (msg.type === "call" && ok) {
      // Строго по одной: параллельные команды давали гонки (снимок/чтение чужой вкладки).
      state.queue = (state.queue || Promise.resolve()).then(async () => {
        let reply;
        try {
          reply = { type: "result", id: msg.id, result: await runCommand(msg.cmd, msg.args) };
        } catch (e) {
          reply = { type: "result", id: msg.id, error: String((e && e.message) || e) };
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
      });
    }
  };

  ws.onclose = () => drop(ws);
  ws.onerror = () => { /* onclose всё сделает */ };
}

function drop(ws) {
  if (state.ws !== ws) return;
  state.ws = null;
  state.bridge = null;
  state.status = "нет мостика";
  scheduleReconnect();
}

// Сторож раз в 15 с: связи нет и переподключение не запланировано/зависло — толкаем заново.
setInterval(() => {
  if (state.ws && state.ws.readyState > 1) drop(state.ws);
  if (!state.ws) { state.retry = 2000; connect(); }
}, 15000);

// ---------- окошко ----------

browser.runtime.onMessage.addListener((msg, sender) => {
  // Принимаем только от своего окошка: не от сайтов и не от content script.
  if (sender.id !== browser.runtime.id || sender.tab || !msg || !msg.popup) return;
  return (async () => {
    const tab = await activeTab().catch(() => null);
    let flash = "";
    if (!state.ws) { state.retry = 2000; connect(); } // открыл окошко — сразу пробуем связаться
    switch (msg.type) {
      case "allow":
        // окошко присылает id и сайт вкладки, которую показало; если активная уже другая — не пускаем
        if (tab && tab.id === msg.tabId && hostOf(tab.url) === msg.site && !locked(tab.url) && isWebUrl(tab.url)) {
          state.allowed.set(tab.id, { by: "user", site: hostOf(tab.url) });
        } else {
          flash = "✗ Вкладка сменилась — открой окошко заново и нажми ещё раз";
        }
        break;
      case "allow_all": {
        // Кнопку жмёт сам пользователь — это его разрешение, в том числе на почту. Замки не открывает.
        for (const t of await browser.tabs.query({})) {
          if (!locked(t.url) && isWebUrl(t.url)) state.allowed.set(t.id, { by: "user", site: hostOf(t.url) });
        }
        break;
      }
      case "kick":
        if (tab && tab.id === msg.tabId) state.allowed.delete(tab.id);
        break;
      case "lock":
        lockAll();
        // Кнопку жмёт пользователь — заодно мостик текущего чата отпускает Safari, чтобы его сразу мог взять другой чат.
        try { if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify({ type: "release" })); } catch (e) {}
        break;
      case "release_all": {
        // Отпустить Safari от чата, который его держит; вкладки и разрешения не трогаем.
        if (!state.ws || state.ws.readyState !== 1 || state.status !== "на связи") { flash = `✓ ${BR} и так свободен — ни один чат его не держит`; break; }
        const ok = await new Promise((res) => {
          const t = setTimeout(() => { state.onReleased = null; res(false); }, 2500);
          state.onReleased = () => { clearTimeout(t); state.onReleased = null; res(true); };
          try { state.ws.send(JSON.stringify({ type: "release" })); } catch (e) { clearTimeout(t); res(false); }
        });
        if (ok) flash = `✓ ${BR} отпущен — его может взять любой чат`;
        else {
          // Старый мостик (до 0.8.2) команду не понимает: рвём связь, но порт он держит до 15 мин простоя.
          try { state.ws.close(); } catch (e) {}
          flash = "✗ Держит старый чат — он не понимает команду. Перезапусти тот чат или подожди до 15 мин";
        }
        break;
      }
      case "set_master":
        try { await setMaster(msg.password, msg.current); flash = "✓ Мастер-пароль сохранён"; }
        catch (e) { flash = "✗ " + e.message; }
        break;
      case "unlock":
        try { await unlock(msg.password); flash = `✓ Замки на госсайтах открыты на ${UNLOCK_MINUTES} мин`; }
        catch (e) { flash = "✗ " + e.message; }
        break;
      case "relock":
        relock();
        flash = "✓ Замки закрыты";
        break;
      case "remember":
        if (!tab || tab.id !== msg.tabId) { flash = "✗ Вкладка сменилась — открой окошко заново"; break; }
        flash = await rememberTab(tab);
        break;
      case "forget": {
        const memos = await getMemos();
        delete memos[msg.host];
        await browser.storage.local.set({ memos });
        flash = `✓ Забыл ${msg.host}`;
        break;
      }
      case "forget_all":
        await browser.storage.local.set({ memos: {} });
        flash = "✓ Забыл все сайты";
        break;
      case "feedback":
        await browser.tabs.create({ url: "https://github.com/svime85-code/safari-hands/issues/new" });
        break;
    }
    return {
      status: state.status + (state.status !== "на связи" && state.why ? ` (${state.why})` : ""),
      tab: tab ? { id: tab.id, locked: locked(tab.url), web: isWebUrl(tab.url), allowed: isAllowed(tab), mail: mailUrl(tab.url), site: hostOf(tab.url) } : null,
      allowedCount: (await browser.tabs.query({})).filter((x) => isAllowed(x) && !locked(x.url)).length,
      flash,
      masterSet: await masterIsSet(),
      unlockedUntil: isUnlocked() ? master.until : 0,
      tabCount: (await browser.tabs.query({})).length,
      lockedCount: (await browser.tabs.query({})).filter((x) => locked(x.url)).length,
      memos: await getMemos(),
    };
  })();
});

badge();
connect();
