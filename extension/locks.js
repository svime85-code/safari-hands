// Замки. Списки зашиты в код.
//  • ГОССАЙТЫ (Госуслуги, налоги, *.gov и т.п.) — закрыты; открываются на 30 минут мастер-паролем,
//    который пользователь сам задаёт в окошке расширения. Не задан пароль — не открываются вовсе.
//  • БАНКИ, ПЛАТЁЖКИ, МЕНЕДЖЕРЫ ПАРОЛЕЙ — закрыты НАВСЕГДА, мастер-пароль их не открывает.
// Почты здесь нет: у почты свой порядок — доступ на вкладку кнопкой «Впустить».
"use strict";
// var, а не const: файл может вставляться в страницу повторно, const тогда падает.

// Открываются мастер-паролем.
var GOV_DOMAINS = [
  "gosuslugi.ru", "nalog.ru", "nalog.gov.ru", "gov.ru", "mos.ru", "gibdd.ru", "pfrf.ru",
  "gov", "gov.uk", "europa.eu", "gc.ca", "gov.au", "bund.de", "gouv.fr",
];

// Закрыты навсегда.
var HARD_LOCKED_DOMAINS = [
  // банки
  "sberbank.ru", "sber.ru", "tbank.ru", "tinkoff.ru", "vtb.ru", "alfabank.ru",
  "gazprombank.ru", "raiffeisen.ru", "rshb.ru", "psbank.ru", "sovcombank.ru", "open.ru", "pochtabank.ru",
  "mkb.ru", "rosbank.ru", "uralsib.ru", "akbars.ru", "bspb.ru", "domrf.ru", "ozonbank.ru", "wb.ru",
  "chase.com", "bankofamerica.com", "wellsfargo.com", "citi.com", "hsbc.com", "barclays.co.uk", "revolut.com",
  "wise.com", "n26.com", "monzo.com", "capitalone.com", "americanexpress.com", "schwab.com", "fidelity.com",
  // платёжки и крипта
  "stripe.com", "coinbase.com", "binance.com", "kraken.com", "venmo.com", "cash.app", "pay.google.com",
  "yoomoney.ru", "yookassa.ru", "qiwi.com", "paypal.com", "nspk.ru", "mironline.ru", "sbp.nspk.ru",
  // менеджеры паролей и учётки Apple
  "1password.com", "bitwarden.com", "lastpass.com", "keepersecurity.com", "dashlane.com",
  "passwords.google.com", "iforgot.apple.com", "appleid.apple.com", "account.apple.com",
  // учётные записи (вход, пароли, привязки, восстановление) — тут Claude делать нечего
  "accounts.google.com", "myaccount.google.com", "id.yandex.ru", "passport.yandex.ru", "id.vk.com", "id.vk.ru",
  "account.mail.ru", "id.rambler.ru", "id.sber.ru", "id.tbank.ru",
];

// Почта и мессенджеры: не замок, но сам себя Claude туда не пускает — только кнопкой пользователя «Впустить».
var MAIL_DOMAINS = [
  "web.telegram.org", "web.whatsapp.com", "vk.com", "vk.ru", "messages.google.com", "web.max.ru", "max.ru",
  "mail.google.com", "mail.yandex.ru", "mail.yandex.com", "360.yandex.ru", "e.mail.ru", "mail.ru", "octavius.mail.ru",
  "mail.rambler.ru", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com",
  "icloud.com", "www.icloud.com", "proton.me", "mail.proton.me", "mail.max.ru",
];

// Схемы, куда Claude нельзя никогда (настройки браузера, файлы с диска и т.п.).
var LOCKED_SCHEMES = ["file:", "about:", "safari-web-extension:", "chrome:", "favorites:", "bookmarks:"];

function hostIn(host, list) {
  host = (host || "").toLowerCase().replace(/\.$/, "");
  return list.some((d) => host === d || host.endsWith("." + d));
}

function mailUrl(url) {
  try { return hostIn(new URL(url).hostname, MAIL_DOMAINS); } catch (e) { return false; }
}

// Что за замок на адресе: null — нет замка, "gov" — открывается мастер-паролем, "hard" — навсегда.
function lockKind(url) {
  if (!url) return "hard";   // адрес неизвестен (грузится или скрыт) — считаем закрытым
  let u;
  try { u = new URL(url); } catch (e) { return "hard"; }
  if (LOCKED_SCHEMES.includes(u.protocol)) return "hard";
  if (hostIn(u.hostname, HARD_LOCKED_DOMAINS)) return "hard";
  if (hostIn(u.hostname, GOV_DOMAINS)) return "gov";
  return null;
}

// true — на этот адрес Claude сейчас нельзя. unlocked — открыты ли замки мастер-паролем.
function urlLocked(url, unlocked) {
  const k = lockKind(url);
  if (k === "hard") return true;
  if (k === "gov") return !unlocked;
  return false;
}
