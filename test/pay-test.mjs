// Замок оплаты: перевод текста жать можно, перевод денег — нельзя. Берёт настоящий код из content.js.
import fs from "node:fs"; import vm from "node:vm";
const src = fs.readFileSync(new URL("../extension/content.js", import.meta.url), "utf8");
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("не нашёл в content.js: " + a); return src.slice(i, j); };
const body = { nodeType: 1 };
const ctx = vm.createContext({ document: { body } });
vm.runInContext(cut('const W = "', "\n") + "\n" + cut("const PAY_WORDS", "function click(ref)") + ";globalThis.F={isPayButton,payInChain};", ctx);
const { isPayButton, payInChain } = ctx.F;
const el = (text, attrs = {}, parent = body, tag = "BUTTON") => ({ nodeType: 1, tagName: tag, innerText: text, parentElement: parent, getAttribute: (n) => attrs[n] ?? null });
let bad = 0;
const check = (label, got, want) => { if (got !== want) bad++; console.log(got === want ? "✅" : "❌ ПРОВАЛ", want ? "под замком:" : "можно жать:", label); };

for (const t of ["Перевести на русский", "Перевести на английский", "Перевести на татарский", "Перевести на другой язык", "ПЕРЕВЕСТИ НА РУССКИЙ", "Перевести на русский",
  "Перевести комментарий", "Перевести страницу", "Перевести субтитры", "Перевести страницу на русский", "Перевести текст", "Перевести сообщение"]) check(t, isPayButton(el(t)), false);

for (const t of ["Перевести", "Перевести деньги", "Перевести средства", "Перевести 500 ₽", "Перевести 500", "Перевести на карту", "Перевести на счёт", "Перевести на счет", "Перевести по номеру телефона",
  "Перевести на русский счёт", "Перевести на русскую карту", "Перевести на русский 500 ₽", "Перевести на английский кошелёк", "Перевести на русский стандарт", "Перевести на русский Перевести",
  "Перевести на", "Перевести другу", "Перевести Анне", "Перевести сообщение и 100 руб", "Перевести текстом", "Перевести на русский язык Оплатить", "Отправить перевод", "Подтвердить перевод", "Перевод денег", "Оплатить", "Купить", "Pay now"])
  check(t, isPayButton(el(t)), true);

check("подпись «Перевести на русский», а на кнопке «Перевести 500 ₽»", isPayButton(el("Перевести 500 ₽", { "aria-label": "Перевести на русский" })), true);
check("подпись «Перевести на русский», а на кнопке «500 ₽»", isPayButton(el("500 ₽", { "aria-label": "Перевести на русский" })), true);
const comment = el("Nice video! 2 дня назад Перевести на русский 12 Ответить", {}, body, "DIV");
check("кнопка перевода внутри комментария", payInChain(el("Перевести на русский", {}, comment)), false);
check("кнопка перевода внутри блока «Перевести 500 ₽»", payInChain(el("Перевести на русский", {}, el("Перевести 500 ₽ Перевести на русский", {}, body, "DIV"))), true);
check("форма с отправкой на /checkout", isPayButton(el("Перевести на русский", { action: "/checkout" }, body, "FORM")), true);
console.log(bad ? `ИТОГ: провалов ${bad}` : "ИТОГ: всё верно");
process.exit(bad ? 1 : 0);
