#!/usr/bin/env node
// Собрать расширение для Firefox из общей папки extension/ в build/firefox/.
// Код тот же, что у Safari; меняется только манифест:
//   - id для Firefox (нужен native messaging),
//   - доступ к страницам <all_urls>: без него Firefox не даёт executeScript и снимок экрана.
//     Какие сайты на самом деле доступны, решают ворота расширения (впущенные вкладки + замки).
// Дальше: about:debugging → «Этот Firefox» → «Загрузить временное дополнение» → build/firefox/manifest.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const GECKO_ID = "safari-hands@svime85-code.github.io";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "extension");
const out = path.join(root, "build", "firefox");

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });

const mf = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
// В Firefox — понятное имя: «Safari» в названии путает тех, кто не знает проект.
mf.name = "Hands for Claude Code";
mf.short_name = "Hands";
mf.description = "Let Claude Code use your Firefox — only on tabs you allow. Banks, payments and password managers are always blocked.";
// Честно: текст впущенных страниц и их адреса/заголовки уходят мостику и дальше в Claude.
// Firefox показывает это при установке. Ключ понимают Firefox 140+.
mf.browser_specific_settings = { gecko: { id: GECKO_ID, strict_min_version: "140.0",
  data_collection_permissions: { required: ["websiteContent", "browsingActivity"] } },
  // На Android ключ data_collection_permissions есть только с 142 (руки там всё равно не работают — нет мостика).
  gecko_android: { strict_min_version: "142.0" } };
if (!mf.permissions.includes("<all_urls>")) mf.permissions.push("<all_urls>");
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(mf, null, 2) + "\n");

console.log("Готово:", path.relative(root, out), "· версия", mf.version, "· id", GECKO_ID);
