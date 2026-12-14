"use strict";
const DEFAULT_NAME = "Claude";
const $ = (id) => document.getElementById(id);
if (typeof browser.runtime.getBrowserInfo === "function") document.body.classList.add("ff");
let NAME = DEFAULT_NAME;

// Надписи под браузер: в Firefox — «Firefox» и его меню вместо «Safari».
if (typeof browser.runtime.getBrowserInfo === "function") {
  $("releaseAll").textContent = "Отпустить Firefox от всех чатов";
  $("offHint").textContent = "Выключить совсем: меню ≡ → Дополнения и темы → Расширения → выключить.";
}

// Нажатая кнопка загорается синим на 2 секунды — видно, что нажатие прошло.
function pressed(btn) {
  btn.classList.add("pressed");
  setTimeout(() => btn.classList.remove("pressed"), 2000);
}

function render(st) {
  $("title").textContent = NAME;
  $("status").textContent = st ? st.status : "?";
  const t = st && st.tab;
  if (t) SHOWN = { id: t.id, site: t.site };
  $("allow").hidden = $("kick").hidden = true;
  $("site").className = "row";
  $("status").textContent = !st ? "?" :
    (st.status === "нет мостика" || st.status === "нет мостика (мостик не запущен)") ? "ждёт чат (мостик не запущен)" :
    st.status.startsWith("нет мостика") ? "нет связи" + st.status.slice("нет мостика".length) : st.status;
  if (!t || !t.web) {
    $("site").textContent = "Эта вкладка — не сайт.";
  } else if (t.locked) {
    $("site").textContent = `🔒 ${t.site} — под замком.`;
    $("site").className = "row locked";
  } else {
    // «На эту вкладку» — переключатель: синий с галочкой, пока Claude тут работает; обычный — когда не пущен.
    $("site").textContent = t.allowed ? `${NAME} работает на ${t.site}.` : `${t.site}: ${NAME} сюда не пущен.`;
    $("allow").textContent = t.allowed ? `✓ ${NAME} на этой вкладке (нажми — выгнать)` : `Впустить ${NAME} на эту вкладку`;
    $("allow").classList.toggle("main", !!t.allowed);
    $("allow").dataset.on = t.allowed ? "1" : "";
    $("allow").hidden = false;
  }
  // «Во все вкладки» — переключатель: синий, пока Claude впущен во все вкладки, кроме замков.
  const all = st && st.tabCount > st.lockedCount && st.allowedCount >= st.tabCount - st.lockedCount;
  $("allowAll").classList.toggle("main", !!all);
  // мастер-пароль
  if (st) {
    const open = st.unlockedUntil > Date.now();
    const till = open ? new Date(st.unlockedUntil).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
    $("mstate").textContent = !st.masterSet ? "пароль ещё не задан" : open ? `🔓 открыты до ${till}` : "🔒 закрыты";
    $("mSet").hidden = st.masterSet;
    $("mOpen").hidden = !st.masterSet || open;
    $("mRelock").hidden = !open;
    if (st.flash) $("flash").textContent = st.flash;
  }
  $("allowAll").textContent = all ? `✓ ${NAME} во всех вкладках (нажми — выйти)` : `Впустить ${NAME} во все вкладки`;
  $("allowAll").dataset.on = all ? "1" : "";
  $("count").textContent = st ? `Впущен на вкладок: ${st.allowedCount}. Под замком — никогда.` : "";
  renderMemos(st);
}

// ⚙ Настройки: имя, память сайтов, версия, отзыв.
let MEMOS = {};
const MEMO_SHORT = 3;   // сколько сайтов видно в свёрнутом списке
let SHOW_ALL = false, LAST_ST = null;
function renderMemos(st) {
  if (!st) return;
  LAST_ST = st;
  MEMOS = st.memos || {};
  const t = st.tab;
  const host = t && t.web && !t.locked ? t.site : "";
  $("remember").hidden = !host;
  if (host) {
    const has = !!MEMOS[host];
    $("remember").textContent = has ? `✓ Запомнил ${host} (нажми — забыть)` : `Запомнить этот сайт (${host})`;
    $("remember").classList.toggle("main", has);
    $("remember").dataset.on = has ? "1" : "";
  }
  const list = $("memoList");
  list.textContent = "";
  // Сначала последние запомненные; видно 3, остальные — по кнопке «Показать все».
  const hosts = Object.keys(MEMOS).sort((a, b) => ((MEMOS[b] && MEMOS[b].saved) || 0) - ((MEMOS[a] && MEMOS[a].saved) || 0) || a.localeCompare(b));
  if (!hosts.length) {
    const p = document.createElement("p"); p.className = "hint"; p.textContent = "Пока ни одного сайта не запомнил.";
    list.appendChild(p);
  }
  for (const h of SHOW_ALL ? hosts : hosts.slice(0, MEMO_SHORT)) {
    const row = document.createElement("div"); row.className = "memo";
    const name = document.createElement("span"); name.textContent = h;
    const x = document.createElement("button"); x.textContent = "✕ забыть"; x.title = "Забыть " + h;
    x.addEventListener("click", async () => { pressed(x); render(await browser.runtime.sendMessage({ popup: true, type: "forget", host: h }).catch(() => null)); });
    row.append(name, x); list.appendChild(row);
  }
  if (hosts.length > MEMO_SHORT) {
    const more = document.createElement("button");
    more.id = "memoMore";
    more.textContent = SHOW_ALL ? "Свернуть список" : `Показать все сайты (${hosts.length})`;
    more.addEventListener("click", () => { SHOW_ALL = !SHOW_ALL; renderMemos(LAST_ST); });
    list.appendChild(more);
  }
  $("forgetAll").hidden = $("showMemo").hidden = !hosts.length;
  if (!$("memoDump").hidden) $("memoDump").textContent = dump();
}
function dump() {
  return Object.entries(MEMOS).map(([h, m]) =>
    h + "\n  поля: " + (m.fields || []).map((f) => f.name).join(" · ") +
    "\n  кнопки: " + (m.buttons || []).map((b) => b.name).join(" · ")).join("\n\n") || "пусто";
}

let SHOWN = null; // вкладка, которую окошко показало (id и сайт) — её и пускаем/выгоняем

async function ask(type) {
  try {
    const extra = SHOWN ? { tabId: SHOWN.id, site: SHOWN.site } : {};
    render(await browser.runtime.sendMessage({ popup: true, type, ...extra }));
  } catch (e) { render(null); }
}

async function load() {
  const { name } = await browser.storage.local.get("name");
  NAME = (name || DEFAULT_NAME).trim() || DEFAULT_NAME;
  $("name").value = NAME;
  await ask("state");
}

$("allow").addEventListener("click", async () => {
  if ($("allow").dataset.on) { await ask("kick"); $("flash").textContent = "✓ Вышел с этой вкладки"; return; }
  $("flash").textContent = ""; await ask("allow"); if (!$("flash").textContent.startsWith("✗")) $("flash").textContent = "✓ Впустил на эту вкладку"; });
$("kick").addEventListener("click", async () => {
  pressed($("kick")); await ask("kick"); $("flash").textContent = "✓ Вышел с этой вкладки"; });
$("allowAll").addEventListener("click", async () => {
  if ($("allowAll").dataset.on) {
    await ask("lock");
    $("flash").textContent = "✓ Вышел из всех вкладок";
    return;
  }
  await ask("allow_all");
  const st = await browser.runtime.sendMessage({ popup: true, type: "state" }).catch(() => null);
  $("flash").textContent = st ? `✓ Впустил во все: ${st.allowedCount} из ${st.tabCount}` + (st.lockedCount ? `, под замком ${st.lockedCount}` : "") : "не получилось";
});
$("lock").addEventListener("click", async () => {
  pressed($("lock")); await ask("lock"); $("flash").textContent = "✓ Руки убраны: доступа нет ни к одной вкладке"; });
$("releaseAll").addEventListener("click", async () => {
  pressed($("releaseAll")); $("flash").textContent = "отпускаю…"; await ask("release_all"); });
$("name").addEventListener("input", async (e) => {
  NAME = e.target.value.trim() || DEFAULT_NAME;
  await browser.storage.local.set({ name: NAME });
  await ask("state");
});

$("gear").addEventListener("click", () => {
  const open = $("settings").hidden;
  $("settings").hidden = !open;
  $("gear").classList.toggle("main", open);
  $("gear").textContent = open ? "✓ Настройки" : "⚙ Настройки";
});
$("remember").addEventListener("click", async () => {
  pressed($("remember"));
  if ($("remember").dataset.on) { render(await browser.runtime.sendMessage({ popup: true, type: "forget", host: SHOWN && SHOWN.site }).catch(() => null)); return; }
  $("flash").textContent = "осматриваю сайт…";
  await ask("remember");
});
$("showMemo").addEventListener("click", () => {
  const show = $("memoDump").hidden;
  $("memoDump").hidden = !show;
  $("showMemo").textContent = show ? "Скрыть записанное" : "Показать, что записано";
  if (show) $("memoDump").textContent = dump();
});
$("forgetAll").addEventListener("click", async () => {
  if (!$("forgetAll").dataset.sure) {
    $("forgetAll").dataset.sure = "1"; $("forgetAll").textContent = "Точно забыть все? Нажми ещё раз";
    setTimeout(() => { delete $("forgetAll").dataset.sure; $("forgetAll").textContent = "Забыть все сайты"; }, 4000);
    return;
  }
  pressed($("forgetAll")); await ask("forget_all");
  delete $("forgetAll").dataset.sure; $("forgetAll").textContent = "Забыть все сайты";
});
$("feedback").addEventListener("click", async () => { pressed($("feedback")); await ask("feedback"); window.close(); });
$("version").textContent = "Версия " + browser.runtime.getManifest().version;

$("mSave").addEventListener("click", async () => {
  pressed($("mSave"));
  const a = $("mNew1").value, b = $("mNew2").value;
  $("mNew1").value = $("mNew2").value = "";
  if (a !== b) { $("flash").textContent = "✗ Пароли не совпали"; return; }
  render(await browser.runtime.sendMessage({ popup: true, type: "set_master", password: a }).catch(() => null));
});
$("mUnlock").addEventListener("click", async () => {
  pressed($("mUnlock"));
  const pw = $("mPass").value;
  $("mPass").value = "";
  $("flash").textContent = "проверяю…";
  render(await browser.runtime.sendMessage({ popup: true, type: "unlock", password: pw }).catch(() => null));
});
$("mPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("mUnlock").click(); });
$("mRelock").addEventListener("click", async () => {
  pressed($("mRelock"));
  render(await browser.runtime.sendMessage({ popup: true, type: "relock" }).catch(() => null));
});

load();
