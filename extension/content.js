// Руки Claude на странице. Вставляется фоном только во вкладки, куда пользователь впустил.
// Пароли, коды и карты не вводит. Произвольный JS от агента не выполняет.
"use strict";

// Руки определяются заново при каждой вставке (так надёжнее после перезагрузок страницы).
// Команду фон передаёт вызовом window.__handsRun(cmd, args) — только данные, без чужого кода.
var HANDS_VERSION = "1.2.0";
{
  window.__handsHands = HANDS_VERSION;

  // ref-ы живут, пока жива страница: между read_page и click руки вставляются заново.
  const st = window.__handsState || (window.__handsState = { refs: new Map(), ids: new WeakMap(), next: 1 });
  const refs = st.refs;          // ref -> WeakRef(element)
  const ids = st.ids;            // element -> ref

  const MAX_TEXT = 40000;
  const MAX_NODES = 400;
  const MAX_SCAN = 8000;      // сколько элементов страницы смотрим в поисках «кликабельных»
  const SCAN_BUDGET_MS = 1500; // и не дольше этого

  function refOf(el) {
    let r = ids.get(el);
    if (!r) {
      r = "e" + st.next++;
      ids.set(el, r);
      refs.set(r, new WeakRef(el));
    }
    return r;
  }

  function byRef(ref) {
    const w = refs.get(String(ref));
    const el = w && w.deref();
    if (!el || !el.isConnected) throw new Error("элемент " + ref + " не найден — прочитай страницу заново (read_page)");
    return el;
  }

  function visible(el) {
    const view = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    if (el.ownerDocument !== document) {
      // элемент во вкладыше (iframe): смотрим видимость самого вкладыша
      const fr = view.frameElement;
      return fr ? visible(fr) : true;
    }
    const st = view.getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // ---- что считаем секретным полем ----
  const SECRET_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-|transaction-)/i;
  // pass ловит и passport — паспорт тоже вводит только пользователь.
  // Границы слов для кириллицы: \b в JS работает только с латиницей, поэтому свои «края» (W).
  const W = "(?<![a-zа-яё0-9])", WE = "(?![a-zа-яё0-9])";
  const SECRET_NAME = new RegExp("(pass|парол|паспорт|снилс|" + W + "инн" + WE + "|" + W + "pin" + WE + "|пин.?код|cvv|cvc|cvn|" + W + "otp" + WE +
    "|sms.?code|код.?из.?смс|код.?подтвержд|код.?из.?сообщ|одноразов|card.?num|cardnumber|cc.?num|номер.?карт|срок.?действ|card.?exp|secret|token|" +
    W + "iban" + WE + "|" + W + "бик" + WE + "|номер.?сч[её]т|расч[её]тн.?сч[её]т|серия|series|номер.?документ|docnumber|doc.?num|passport)", "i");

  function isSecretField(el) {
    if (!el || !el.tagName) return false;
    if (el.tagName === "INPUT") {
      const t = (el.type || "").toLowerCase();
      if (t === "password" || t === "file" || t === "hidden") return true;
    }
    const ac = (el.getAttribute("autocomplete") || "").trim().split(/\s+/).pop();
    if (ac && SECRET_AUTOCOMPLETE.test(ac)) return true;
    const doc = el.ownerDocument || document;
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => { const n = id && doc.getElementById(id); return n ? n.innerText : ""; }).join(" ");
    const labels = el.labels ? [...el.labels].map((l) => l.innerText).join(" ") : "";
    const label = [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.getAttribute("title"), by, labels].join(" ");
    if (SECRET_NAME.test(label)) return true;
    // Клетки кода (4–6 полей по одной цифре): короткое числовое поле, а рядом текст про код
    if (el.tagName === "INPUT") {
      const ml = Number(el.getAttribute("maxlength") || 0);
      const numeric = /numeric|tel|decimal/.test((el.getAttribute("inputmode") || "") + " " + (el.type || ""));
      if ((ml > 0 && ml <= 8) || numeric) {
        let p = el.parentElement;
        for (let k = 0; k < 4 && p; k++, p = p.parentElement) {
          const t = (p.innerText || "").slice(0, 400);
          if (/код|code|смс|sms|подтвержд/i.test(t)) return true;
        }
      }
    }
    return false;
  }

  // ---- дерево элементов ----
  const INTERACTIVE = "a[href], button, input, textarea, select, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [role=option], [contenteditable=''], [contenteditable=true], [onclick]";

  function roleOf(el) {
    const r = el.getAttribute("role");
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === "a") return "link";
    if (t === "input") return "input:" + (el.type || "text");
    if (t === "select") return "select";
    if (t === "textarea") return "textarea";
    if (t === "summary") return "button";
    if (el.isContentEditable || (el.ownerDocument && el.ownerDocument.designMode === "on" && el.tagName === "BODY")) return "editable";
    if (t !== "button") return "clickable";
    return t;
  }

  function nameOf(el) {
    if (el.ownerDocument !== document && el.tagName === "BODY") {
      const t = (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80);
      return "Текст письма (редактор" + (el.__handsFrameTitle ? ": " + el.__handsFrameTitle : "") + ")" + (t ? " — сейчас: " + t : "");
    }
    const s = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") ||
      (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute("placeholder") ||
      el.innerText || el.value || "";
    return String(s).replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function describe(el) {
    const d = { ref: refOf(el), role: roleOf(el), name: nameOf(el) };
    if (el.tagName === "A") d.href = el.href;
    const host = el.parentElement && el.parentElement.closest("a[href]");
    if (host) {
      d.inside = host.href; // к какой строке (письму) относится значок
      if (!d.name || d.name === nameOf(host)) d.name = toggleName(el);
    }
    if (el.getAttribute("aria-checked")) d.checked = el.getAttribute("aria-checked") === "true";
    if (typeof isPayButton === "function" && isPayButton(el)) { d.pay = true; d.name += " (оплата — жмёт пользователь)"; }
    if (isSecretField(el)) { d.secret = true; d.name = d.name + " (секретное поле — вводит пользователь)"; }
    else if ("value" in el && el.tagName !== "BUTTON" && el.value) d.value = String(el.value).slice(0, 200);
    if (el.disabled) d.disabled = true;
    if (el.type === "checkbox" || el.type === "radio") d.checked = !!el.checked;
    return d;
  }

  function headings() {
    return [...document.querySelectorAll("h1,h2,h3")].filter(visible).slice(0, 60)
      .map((h) => h.tagName.toLowerCase() + ": " + h.innerText.replace(/\s+/g, " ").trim().slice(0, 150));
  }

  // Всё, на что можно нажать: обычные кнопки и ссылки плюс «самодельные» —
  // строки писем, плитки и т.п., у которых курсор-рука (сайты вешают на них клик скриптом).
  // Берём внешний элемент с рукой, вложенные пропускаем, чтобы не дублировать.
  function clickables() {
    const std = new Set(document.querySelectorAll(INTERACTIVE));
    const out = [];
    const seen = new Set();
    const all = document.body ? document.body.getElementsByTagName("*") : [];
    const t0 = Date.now();
    let n = 0;
    for (const el of all) {
      if (out.length >= MAX_NODES + 200 || ++n > MAX_SCAN || Date.now() - t0 > SCAN_BUDGET_MS) break;
      // Сверх 400 берём только настоящие кнопки и поля — иначе в длинных чатах терялась строка ввода и «Отправить».
      if (out.length >= MAX_NODES && !std.has(el)) continue;
      if (std.has(el)) {
        if (visible(el)) { out.push(el); seen.add(el); }
        continue;
      }
      let pointer = false;
      try { pointer = getComputedStyle(el).cursor === "pointer"; } catch (e) {}
      if (!pointer) continue;
      if (seen.size && insideSeen(el, seen)) {
        // Внутри строки письма берём только «значки»: галочку, звёздочку и т.п.
        if (looksLikeToggle(el) && visible(el)) { out.push(el); seen.add(el); }
        continue;
      }
      const p = el.parentElement;
      if (p && getComputedStyle(p).cursor === "pointer" && !looksLikeToggle(el)) continue; // не самый внешний
      if (!visible(el) || !(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title"))) continue;
      out.push(el);
      seen.add(el);
    }
    // Редакторы писем во вкладышах (iframe) того же сайта: тело с contenteditable или designMode.
    for (const fr of document.querySelectorAll("iframe")) {
      let doc = null;
      try { doc = fr.contentDocument; } catch (e) {}
      if (!doc || !doc.body || !visible(fr)) continue;
      if (doc.body.isContentEditable || doc.designMode === "on") {
        doc.body.__handsFrameTitle = fr.getAttribute("title") || fr.getAttribute("aria-label") || "";
        out.push(doc.body);
      }
    }
    return out;
  }

  const TOGGLE_CLASS = /(check|select|choose|tick|mark|star|flag|галоч)/i;

  // Маленький значок без текста или элемент с «галочным» классом/подписью.
  function looksLikeToggle(el) {
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    const label = (el.getAttribute("aria-label") || el.getAttribute("title") || "") + " " + cls + " " + (el.dataset ? Object.keys(el.dataset).join(" ") : "");
    if (TOGGLE_CLASS.test(label)) return true;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.width <= 40 && r.height <= 40 && !(el.innerText || "").trim();
  }

  function toggleName(el) {
    const cls = typeof el.className === "string" ? el.className : "";
    if (/check|select|choose|tick|галоч/i.test(cls + (el.getAttribute("aria-label") || ""))) return "галочка";
    if (/star|flag|mark/i.test(cls)) return "отметка";
    return "значок";
  }

  function insideSeen(el, seen) {
    for (let p = el.parentElement; p; p = p.parentElement) if (seen.has(p)) return true;
    return false;
  }

  // Непрочитанное (письма, сообщения): подсказки сайта в классах и подписях строки + жирный шрифт.
  const UNREAD_CLASS = /(^|[^a-z])(un-?read|unseen|is-?new|not-?read|new-?message)|Unread|Unseen|IsNew|NotRead/;
  const UNREAD_LABEL = /непрочитан|не прочитан|новое письмо|unread/i;
  // «не прочитано 134» у папки — это счётчик, а не метка письма.
  const isCounter = (v) => /прочитан[а-яё]*[\s:,—-]*\d|unread[\s:,(-]*\d/i.test(v);
  function unreadHint(el) {
    let n = el;
    for (let i = 0; n && i < 5; i++, n = n.parentElement) {
      const cls = typeof n.className === "string" ? n.className : (n.getAttribute && n.getAttribute("class")) || "";
      if (UNREAD_CLASS.test(cls)) return true;
      for (const a of ["aria-label", "title", "data-unread", "data-seen", "data-read"]) {
        const v = n.getAttribute && n.getAttribute(a);
        if (v == null) continue;
        if (a === "data-unread" && v !== "false" && v !== "0") return true;
        if ((a === "data-seen" || a === "data-read") && (v === "false" || v === "0")) return true;
        if ((a === "aria-label" || a === "title") && UNREAD_LABEL.test(v) && !isCounter(v)) return true;
      }
    }
    for (const x of el.querySelectorAll("[aria-label],[title]")) {
      const v = x.getAttribute("aria-label") || x.getAttribute("title") || "";
      if (UNREAD_LABEL.test(v) && !isCounter(v)) return true;
    }
    return false;
  }
  // Кружок-счётчик внутри строки (Telegram, WhatsApp, мессенджеры): класс badge/counter/unread и цифра > 0.
  const BADGE_CLASS = /badge|counter|unread/i;
  function badgeCount(el) {
    let k = 0;
    for (const x of el.querySelectorAll("*")) {
      if (++k > 80) break;
      const cls = typeof x.className === "string" ? x.className : (x.getAttribute && x.getAttribute("class")) || "";
      if (!BADGE_CLASS.test(cls)) continue;
      const t = (x.textContent || "").trim();
      if (!/^\d{1,5}\+?$/.test(t) || parseInt(t, 10) < 1) continue;
      if (!x.getClientRects().length) continue;
      return parseInt(t, 10);
    }
    return 0;
  }
  function maxWeight(el) {
    let w = 0, k = 0;
    for (const x of [el, ...el.querySelectorAll("*")]) {
      if (++k > 40) break;
      if (![...x.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim())) continue;
      const fw = parseInt(getComputedStyle(x).fontWeight, 10) || 400;
      if (fw > w) w = fw;
    }
    return w;
  }
  // Ссылки одного вида (адреса отличаются только цифрами): если часть жирные, а часть нет — жирные непрочитанные.
  function markUnread(pairs) {
    const groups = new Map();
    for (const [el, d] of pairs) {
      if (el.tagName !== "A" || !d.href) continue;
      if (unreadHint(el)) d.unread = true;
      const n = badgeCount(el);
      if (n) { d.unread = true; d.unreadCount = n; }
      const shape = d.href.replace(/[?#].*$/, "").replace(/\d+/g, "#");
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape).push([el, d]);
    }
    for (const g of groups.values()) {
      if (g.length < 3 || g.some(([, d]) => d.unread)) continue;
      const ws = g.map(([el]) => maxWeight(el));
      const lo = Math.min(...ws), hi = Math.max(...ws);
      if (hi >= 600 && hi - lo >= 200) g.forEach(([, d], i) => { if (ws[i] === hi) d.unread = true; });
    }
  }

  // Медиа на экране (стикеры, фото, видео, голосовые): у них нет текста, поэтому описываем отдельно.
  const MEDIA_KIND = [[/sticker/i, "стикер"], [/voice|ptt/i, "голосовое"], [/(^|[^a-z])round([^a-z]|$)|RoundVideo|round-?video/i, "кружок"], [/gif/i, "гиф"],
    [/video/i, "видео"], [/photo|picture|image|media/i, "фото"], [/audio/i, "аудио"], [/document|attachment/i, "файл"]];
  const MEDIA_SKIP = /avatar|emoji|icon|logo|profile-photo|userpic|background|wallpaper/i;
  const MEDIA_BOX = /message|bubble|msg|post/i;
  const clsOf = (n) => typeof n.className === "string" ? n.className : (n.getAttribute && n.getAttribute("class")) || "";
  function mediaList() {
    const out = [], seen = new Set(), taken = [];
    for (const el of document.querySelectorAll("img,video,canvas,audio,[class*=voice],[class*=Voice],[class*=sticker],[class*=Sticker]")) {
      if (out.length >= 20) break;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      let kind = null, skip = false, inBox = false;
      for (let p = el, i = 0; p && i < 7; p = p.parentElement, i++) {
        const c = clsOf(p);
        if (MEDIA_SKIP.test(c)) { skip = true; break; }
        if (!kind) for (const [re, k] of MEDIA_KIND) if (re.test(c)) { kind = k; break; }
        if (MEDIA_BOX.test(c)) inBox = true;
      }
      if (skip || !kind && !inBox) continue;
      if (kind !== "голосовое" && kind !== "аудио" && (r.width < 64 || r.height < 64)) continue;
      if (taken.some((t) => t.contains(el) || el.contains(t))) continue; // одно сообщение — одна запись
      kind = kind || (el.tagName === "VIDEO" ? "видео" : "картинка");
      const sound = kind === "голосовое" || kind === "аудио";
      const dur = sound ? ((el.innerText || "").match(/\b\d{1,2}:\d{2}\b/) || [""])[0] : "";
      let box = sound ? el.parentElement : el, time = "";
      for (let i = 0; box && i < 8; i++, box = box.parentElement) {
        const m = (box.innerText || "").match(/\b\d{1,2}:\d{2}\b/g);
        if (m) { time = m[m.length - 1]; break; }
      }
      const key = box || el;
      if (seen.has(key)) continue;
      seen.add(key);
      taken.push(el);
      const img = el.matches("img,video,canvas,audio") ? el : el.querySelector("img[alt],[aria-label]");
      const src = img || el;
      const label = (src.getAttribute("alt") || src.getAttribute("aria-label") || src.getAttribute("title") || "").trim().slice(0, 60);
      out.push(Object.assign({ kind }, label ? { label } : {}, dur ? { duration: dur } : {}, time ? { time } : {}));
    }
    return out;
  }

  function readPage() {
    let text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n");
    const truncated = text.length > MAX_TEXT;
    if (truncated) text = text.slice(0, MAX_TEXT);
    const els = clickables();
    const nodes = els.map(describe);
    try { markUnread(els.map((el, i) => [el, nodes[i]])); } catch (e) {}
    const unread = nodes.filter((d) => d.unread).length;
    const fileInputs = [...document.querySelectorAll("input[type=file]")].slice(0, 20).map((el) => ({ ref: refOf(el), role: "file", name: nameOf(el) || "поле для файла", accept: el.accept || "", multiple: !!el.multiple }));
    let media = [];
    try { media = mediaList(); } catch (e) {}
    return Object.assign({ title: document.title, url: location.href, headings: headings(), unreadMarked: unread, text, truncated, elements: nodes, fileInputs }, media.length ? { media } : {});
  }

  function find(query) {
    const q = String(query || "").toLowerCase().trim();
    if (!q) throw new Error("пустой запрос");
    const out = [];
    for (const el of clickables()) {
      const d = describe(el);
      if ((d.name + " " + (d.href || "") + " " + d.role).toLowerCase().includes(q)) out.push(d);
      if (out.length >= 30) break;
    }
    // и обычный текст на странице
    const hits = [];
    if (document.body) {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode()) && hits.length < 20) {
        const t = n.nodeValue;
        const i = t.toLowerCase().indexOf(q);
        if (i >= 0 && n.parentElement && visible(n.parentElement)) {
          hits.push(t.slice(Math.max(0, i - 60), i + q.length + 60).replace(/\s+/g, " ").trim());
        }
      }
    }
    return { elements: out, text: hits };
  }

  // ---- памятка сайта: только устройство (поля и управляющие кнопки), без текста страницы ----
  // Пишется по кнопке пользователя «Запомнить этот сайт». Имена полей — только из подписей (aria-label,
  // placeholder, label), не из содержимого: в поле может быть черновик сообщения.
  const CONTROL_WORDS = /(отправ|send|найти|поиск|search|сообщени|message|ответ|reply|прикреп|attach|написать|compose|новое|новый|new|меню|menu|назад|back|закрыть|close|далее|next|сохран|save|настрой|settings|фильтр|filter|эмодзи|emoji|стикер|sticker|голос|voice)/i;
  function fieldLabel(el) {
    const s = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title") ||
      (el.labels && el.labels[0] && el.labels[0].innerText) || "";
    return String(s).replace(/\s+/g, " ").trim().slice(0, 40);
  }
  function survey() {
    const fields = [], buttons = [];
    const personal = /\d{1,2}:\d{2}|@|\d{5,}/; // время, почта, номера — это уже чьи-то данные, не устройство сайта
    for (const el of clickables()) {
      if (isSecretField(el) || el.ownerDocument !== document) continue;
      const role = roleOf(el);
      if (/^(input:(text|search|email|url)|textarea|editable|textbox|searchbox|combobox)$/.test(role)) {
        const name = fieldLabel(el);
        if (name && !personal.test(name) && !fields.some((f) => f.name === name)) fields.push({ role, name });
      } else {
        const name = nameOf(el);
        if (name && name.length <= 40 && CONTROL_WORDS.test(name) && !personal.test(name) && !isPayButton(el) &&
            !buttons.some((b) => b.name === name)) buttons.push({ role, name });
      }
    }
    return { fields: fields.slice(0, 10), buttons: buttons.slice(0, 20) };
  }

  // Платёжные кнопки руки не жмут нигде, даже при открытых замках — платит только человек сам.
  const PAY_WORDS = new RegExp("(оплат|заплат|перевести|перевод" + "\\s+(денег|средств)|отправить\\s+перевод|купить|оформить|заказать|оформление\\s+заказа|пополнить|внести\\s+(деньги|средства|платёж|платеж)|" +
    "подтвердить\\s+(платёж|платеж|оплату|перевод|покупку|заказ|списание)|списать|списание|подписаться\\s+за|" + W + "pay" + WE + "|pay\\s*now|checkout|" + W + "buy" + WE +
    "|top\\s*up|place\\s+order|purchase|subscribe|donate|пожертвов)", "i");

  // «Перевести на русский», «Перевести комментарий» — перевод текста, не денег: эти слова из проверки вырезаем.
  // Вырезаем только при явном языке или явном тексте. Голое «Перевести» остаётся под замком.
  // Если рядом есть хоть что-то денежное, не вырезаем ничего: лишний запрет дешевле лишнего платежа.
  const LANGS = "(?:русский|английский|татарский|башкирский|украинский|белорусский|казахский|узбекский|немецкий|французский|испанский|итальянский|португальский|польский|турецкий|китайский|японский|корейский|арабский|другой\\s+язык)";
  const TEXT_THINGS = "(?:комментари[йи]|страниц[уы]|субтитры|текст|сообщени[ея])";
  const TRANSLATE_TEXT = new RegExp(W + "перевести\\s+(?:" + TEXT_THINGS + "(?:\\s+на\\s+" + LANGS + ")?|на\\s+" + LANGS + ")" + WE, "gi");
  const MONEY_NEAR = new RegExp("[₽$€£¥₸₴₺]|" + W + "(?:руб|р\\.|коп|деньг|денег|денеж|средств|сумм|карт|сч[её]т|кошел|баланс|банк|стандарт|сбп|номер|телефон|получател|комисси|плат[её]ж|rub|usd|eur|iban)", "i");

  function isPayText(t) {
    return PAY_WORDS.test(MONEY_NEAR.test(t) ? t : t.replace(TRANSLATE_TEXT, " "));
  }

  function isPayButton(el) {
    if (!el || !el.getAttribute) return false;
    const own = (el.innerText || "").replace(/\s+/g, " ").trim();
    const parts = [el.getAttribute("value") || "", el.getAttribute("aria-label") || "", el.getAttribute("title") || "",
      own.length <= 200 ? own : ""];  // у больших блоков весь текст не берём — иначе «оплата» где-то на странице
    if (el.tagName === "A") parts.push(el.getAttribute("href") || "");
    if (el.tagName === "FORM") parts.push(el.getAttribute("action") || "");
    return isPayText(parts.join(" "));
  }

  // Оплата где-то в цепочке: сам элемент, реальная цель клика и все их предки до body.
  function payInChain(...els) {
    for (const start of els) {
      for (let p = start; p && p !== document.body && p.nodeType === 1; p = p.parentElement) {
        if (isPayButton(p)) return true;
      }
    }
    return false;
  }

  function click(ref) {
    return clickElement(byRef(ref));
  }

  // Нажать по видимому тексту: для «кнопок», сделанных простым текстом (вкладки Госуслуг, «Медкарта»).
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();

  function clickText(text, nth) {
    const { el, count, i } = findByText(text, nth);
    const r = clickElement(el);
    r.found = count;
    if (count > 1) r.note = `таких мест ${count}, нажал №${i}; другое — nth`;
    return r;
  }

  function findByText(text, nth) {
    const q = norm(text);
    if (!q) throw new Error("пустой текст");
    const exact = [], partial = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n, count = 0;
    const t0 = Date.now();
    while ((n = w.nextNode()) && count++ < 50000 && Date.now() - t0 < 1500) {
      const v = norm(n.nodeValue);
      if (!v || !v.includes(q)) continue;
      const el = n.parentElement;
      if (!el || !visible(el)) continue;
      (v === q || norm(el.innerText) === q ? exact : partial).push(el);
    }
    const list = exact.length ? exact : partial.filter((el) => norm(el.innerText).length <= q.length + 30);
    if (!list.length) throw new Error("на странице нет видимого текста «" + text + "»");
    const i = Math.max(1, Number(nth) || 1);
    if (i > list.length) throw new Error(`текст «${text}» найден ${list.length} раз, а просили №${i}`);
    return { el: list[i - 1], count: list.length, i };
  }

  function clickElement(el) {
    // оплату проверяем и у самого элемента, и у кнопки/ссылки, внутри которой он сидит
    if (payInChain(el)) throw new Error("это кнопка оплаты/перевода — её жмёт только пользователь сам");
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    // Как настоящая мышь: жмём в самый верхний элемент в центре кнопки.
    // Сайты часто слушают клик на внутреннем элементе, а не на обёртке.
    let target = document.elementFromPoint(x, y);
    if (!target || !(el === target || el.contains(target))) target = el;
    // реальная цель клика (то, что лежит в центре) — тоже проверяем со всеми предками
    if (payInChain(target)) throw new Error("в этом месте кнопка оплаты/перевода — её жмёт только пользователь сам");
    const opts = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true };
    target.dispatchEvent(new PointerEvent("pointerover", opts));
    target.dispatchEvent(new MouseEvent("mouseover", opts));
    target.dispatchEvent(new PointerEvent("pointerdown", opts));
    target.dispatchEvent(new MouseEvent("mousedown", opts));
    if (el.focus) el.focus();
    const up = Object.assign({}, opts, { buttons: 0 });
    target.dispatchEvent(new PointerEvent("pointerup", up));
    target.dispatchEvent(new MouseEvent("mouseup", up));
    target.dispatchEvent(new MouseEvent("click", up));
    return { clicked: describe(el), target: target === el ? "сам элемент" : target.tagName.toLowerCase() };
  }

  // Прикрепить файлы: в поле «выбрать файл» или перетаскиванием на зону загрузки.
  // Сами файлы приходят от мостика — только из папки «Загрузки/SafariHands».
  function upload(ref, files, text) {
    const el = ref ? byRef(ref) : findByText(text, 1).el;
    if (!Array.isArray(files) || !files.length) throw new Error("нет файлов");
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.mime || "application/octet-stream" }));
    }
    const names = files.map((f) => f.name);
    if (el.tagName === "INPUT" && (el.type || "").toLowerCase() === "file") {
      el.files = dt.files;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { uploaded: names, how: "в поле файла" };
    }
    for (const t of ["dragenter", "dragover", "drop"]) {
      el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    return { uploaded: names, how: "перетаскиванием на элемент" };
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype :
      el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, value);
  }

  function type(ref, text, opts) {
    const el = byRef(ref);
    if (isSecretField(el)) throw new Error("это секретное поле (пароль, код, карта) — его заполняет только пользователь");
    const okInput = el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "image", "reset", "range", "color"].includes((el.type || "").toLowerCase());
    text = String(text == null ? "" : text);
    el.scrollIntoView({ block: "center" });
    el.focus();
    if (okInput || el.tagName === "TEXTAREA") {
      setNativeValue(el, opts.append ? el.value + text : text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el.tagName === "SELECT") {
      const opt = [...el.options].find((o) => o.value === text || o.text.trim() === text.trim());
      if (!opt) throw new Error("в списке нет варианта «" + text + "»");
      setNativeValue(el, opt.value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el.isContentEditable || (el.ownerDocument.designMode === "on" && el.tagName === "BODY")) {
      const doc = el.ownerDocument, view = doc.defaultView;
      if (!opts.append) {
        // Полная замена: убираем всё вместе с оформлением (цитаты, шрифты), иначе текст наследует их.
        el.innerHTML = "";
        const block = doc.createElement(el.tagName === "BODY" ? "p" : "div");
        block.appendChild(doc.createElement("br"));
        el.appendChild(block);
        const range = doc.createRange();
        range.setStart(block, 0); range.collapse(true);
        const sel = view.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      } else {
        const range = doc.createRange();
        range.selectNodeContents(el); range.collapse(false);
        const sel = view.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      }
      // execCommand держит историю отмены и понятен редакторам писем; переносы строк — отдельными абзацами
      // Пустая строка = новый абзац (отступ даёт сам редактор), одиночный перенос = перенос строки.
      // Раньше каждая пустая строка давала лишний пустой абзац — в письме выходили двойные пробелы.
      const paras = text.replace(/\r/g, "").split(/\n\s*\n+/);
      let ok = true;
      paras.forEach((para, i) => {
        if (i > 0) ok = doc.execCommand("insertParagraph") && ok;
        para.split("\n").forEach((line, j) => {
          if (j > 0) ok = (doc.execCommand("insertLineBreak") || doc.execCommand("insertHTML", false, "<br>")) && ok;
          if (line) ok = doc.execCommand("insertText", false, line) && ok;
        });
      });
      if (!ok) {
        el.textContent = opts.append ? el.textContent + text : text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
      }
    } else {
      throw new Error("сюда нельзя ввести текст: " + roleOf(el));
    }
    if (opts.enter) {
      for (const t of ["keydown", "keypress", "keyup"]) {
        el.dispatchEvent(new KeyboardEvent(t, { bubbles: true, cancelable: true, key: "Enter", code: "Enter", keyCode: 13, which: 13 }));
      }
      if (el.form && el.tagName === "INPUT") {
        const subs = [...el.form.querySelectorAll("button[type=submit], input[type=submit], button:not([type]), [role=button]")];
        if (isPayButton(el.form) || subs.some((b) => isPayButton(b))) throw new Error("эта форма — оплата/перевод, отправляет только пользователь сам");
        el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
      } else if (el.tagName === "TEXTAREA" || el.isContentEditable) {
        // Мессенджеры часто не верят программному Enter (MAX). Если через 0,5 с текст ещё в поле —
        // жмём ближайшую кнопку «Отправить» рядом с полем (не оплату).
        const left = () => (el.tagName === "TEXTAREA" ? el.value : el.innerText).trim();
        setTimeout(() => {
          if (!left()) return;
          let box = el.parentElement;
          for (let i = 0; box && i < 8; i++, box = box.parentElement) {
            const btn = [...box.querySelectorAll("button, [role=button]")].find((b) => visible(b) && /(отправ|send)/i.test(nameOf(b)) && !isPayButton(b));
            if (btn) { try { clickElement(btn); } catch (e) {} return; }
          }
        }, 500);
        return { typed: describe(el), note: "Enter нажат; если сайт его не примет — через 0,5 с сам нажму «Отправить» рядом с полем" };
      }
    }
    return { typed: describe(el) };
  }

  function scroll(args) {
    if (args.ref) {
      byRef(args.ref).scrollIntoView({ block: "center" });
    } else {
      const h = window.innerHeight * 0.8;
      const d = { down: [0, h], up: [0, -h], top: null, bottom: null }[args.direction || "down"];
      if (args.direction === "top") window.scrollTo(0, 0);
      else if (args.direction === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
      else if (d) window.scrollBy(d[0], d[1]);
      else throw new Error("направление: down, up, top, bottom");
    }
    return { scrollY: Math.round(window.scrollY), height: document.documentElement.scrollHeight, viewport: window.innerHeight };
  }

  window.__handsRun = function (cmd, a, ctx) {
    ctx = ctx || {};
    // второй замок прямо на странице
    if (typeof urlLocked !== "function" || urlLocked(location.href, ctx.unlocked === true)) return { error: "🔒 сайт закрыт замком" };
    // страница сменилась между проверкой в фоне и командой — ничего не делаем
    if (ctx.host !== location.hostname) return { error: "страница сменилась (" + location.hostname + "), повтори команду" };
    // почта — только если пользователь впустил именно на этом сайте
    if (mailUrl(location.href) && ctx.mailHost !== location.hostname) return { error: "это почта/мессенджер: сюда впускает только пользователь кнопкой «Впустить»" };
    try {
      a = a || {};
      let r;
      switch (cmd) {
        case "ping": r = { hands: HANDS_VERSION, url: location.href }; break;
        case "read_page": r = readPage(); break;
        case "find": r = find(a.query); break;
        case "click": r = click(a.ref); break;
        case "click_text": r = clickText(a.text, a.nth); break;
        case "type": r = type(a.ref, a.text, { append: !!a.append, enter: !!a.enter }); break;
        case "scroll": r = scroll(a); break;
        case "upload": r = upload(a.ref, a.files, a.text); break;
        case "survey": r = survey(); break;
        default: throw new Error("нет такой команды на странице: " + cmd);
      }
      // через executeScript проходят только простые данные
      return { result: JSON.parse(JSON.stringify(r)) };
    } catch (e) {
      return { error: String(e.message || e) };
    }
  };
}
// Последнее выражение — ответ для executeScript: видно, что руки на месте.
"hands:" + window.__handsHands;
