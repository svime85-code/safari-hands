# Safari Hands — руки для Claude Code в Safari (macOS)

[English below](#english)

Расширение Safari плюс маленький MCP-сервер. С ними Claude Code работает в **вашем** Safari: читает страницы, нажимает, вводит текст, открывает и закрывает вкладки. Но только там, куда вы его впустили, и под замками, которые зашиты в код.

> ⚠️ Проект любительский и отдаётся **как есть, без гарантий** (лицензия MIT). Вы даёте ИИ доступ к своему браузеру. Прочитайте раздел «Замки», прежде чем ставить.

## Как это устроено

```
Claude Code ──stdio(MCP)──▶ bridge/server.mjs ──WebSocket 127.0.0.1 + токен──▶ расширение Safari
                                   │                                              ▲
                                   └── ~/.config/safari-hands/bridge.json (0600) ─┘ (порт и токен,
                                                                  через приложение-контейнер)
```

- Мостик написан на Node, зависимостей нет. В интернет он не ходит, слушает только `127.0.0.1:47290`. Токен новый при каждом запуске.
- Расширение получает порт и токен от своего приложения-контейнера через native messaging. Приложение умеет читать только папку `~/.config/safari-hands/`.
- Safari берётся на первой команде и отпускается через 15 минут без команд (`SAFARI_HANDS_IDLE_MIN`). Так им по очереди пользуются несколько чатов. Кнопка «Отпустить Safari от всех чатов» освобождает его сразу.

## Замки (по умолчанию для всех)

- **Вкладки — только по разрешению.** Кнопка расширения → «Впустить Claude на эту вкладку» или «во все вкладки». Вкладки, которые Claude открыл сам, считаются впущенными.
- **Почта и мессенджеры** (Gmail, Яндекс, Mail.ru, Outlook, iCloud, Proton, Telegram, WhatsApp, VK, MAX…) открываются только вашей кнопкой и только на том сайте, куда вы впустили.
- **Банки, платёжки, крипта, менеджеры паролей, страницы аккаунтов** (вход, пароли, восстановление) закрыты **навсегда**. Открыть их нельзя ничем.
- **Госсайты** (Госуслуги, налоги, `*.gov`, gov.uk и т.п.) закрыты. Если вы сами зададите в окошке расширения мастер-пароль, их можно открыть на 30 минут. Пароль хранится как PBKDF2-SHA256 (600 тыс. итераций). После ошибок включается пауза, и она растёт. Замки снова закрываются после 30 минут, после сна Mac и по кнопке «Убрать руки».
- **Оплата.** Кнопки и формы оплаты, перевода и покупки руки не нажимают ни на одном сайте.
- **Секретные поля.** Пароли, коды из SMS, карты, паспорт и номера документов руки не вводят.
- **Файлы** для загрузки берутся только из `~/Downloads/SafariHands`, по 5 файлов и до 10 МБ каждый.
- **Письма и сообщения отправлять — только после вашего «да» в чате.** Это правило для Claude, его нужно прописать в инструкции (`CLAUDE.md`), см. ниже.
- Значок расширения синий, когда Claude впущен на открытую вкладку, и бледный, когда нет.

Списки сайтов лежат в `extension/locks.js`, их можно дополнять. Закрытые навсегда сайты нарочно не открываются ни кнопкой, ни настройкой. Если вы сами правите код, чтобы их открыть, вы делаете это на свой риск.

## Установка

Нужны macOS с Safari 17 или новее, Xcode, Node.js 18 или новее и Claude Code.

1. **Собрать и поставить приложение** (бесплатного Apple ID хватит):
   ```bash
   BUNDLE_ID=com.yourname.safari-hands TEAM=<ваш Team ID> ./tools/install.sh
   ```
   Team ID ищите в Xcode → Settings → Accounts → ваш Apple ID. Подойдёт и «Personal Team». `BUNDLE_ID` должен быть уникальным, возьмите свой.
2. **Включить расширение:** Safari → Настройки → Расширения → «Safari Hands». Дайте ему разрешение «на всех сайтах». Это лишь техническая возможность, сами вкладки всё равно впускаете вы кнопкой.
3. **Подключить к Claude Code:**
   ```bash
   claude mcp add safari --scope user -- node /полный/путь/safari-hands/bridge/server.mjs
   ```
4. Перезапустите чат Claude Code. Откройте сайт, нажмите значок «H» → «Впустить Claude на эту вкладку».

Проверка замков без Safari: `node test/gate-test.mjs` и `node test/master-test.mjs`.

### Про подпись Apple

- **Сборка у себя** (способ выше) работает с бесплатным Apple ID: Safari принимает расширение, подписанное вашим сертификатом Apple Development, на вашем Mac. Галочка «Разрешить неподписанные расширения» не нужна.
- **Готовое приложение для других** без Xcode требует платного Apple Developer Program (99 $ в год). С ним приложение подписывается Developer ID и проходит нотаризацию. Safari 18.4 и новее принимает такие расширения вне App Store. Второй путь — Mac App Store.
- Без подписи остаётся только режим разработчика Safari («Разрешить неподписанные расширения»), а он сбрасывается при каждом перезапуске Safari.

### Память сайтов

В окошке расширения есть «⚙ Настройки». Там можно нажать «Запомнить этот сайт». Руки запишут только устройство сайта: подписи полей (например, «Найти», «Сообщение») и управляющих кнопок («Отправить сообщение»). Текст страниц, переписка, время, адреса и номера не сохраняются. Памятка хранится в этом браузере (storage расширения) и никуда не отправляется. Чат получает её вместе с `read_page`. Забыть один сайт или все сразу можно там же, а кнопка «Показать, что записано» показывает всё целиком.

### Firefox (бета)

Тот же код расширения и тот же мостик работают в Firefox 140+ на macOS и Linux (проверено на Firefox 161, macOS). Xcode и Apple ID не нужны.

1. Собрать расширение и прописать native-хост (только файлы в домашней папке):
   ```bash
   ./firefox/install.sh
   ```
2. Firefox → `about:debugging` → «Этот Firefox» → «Загрузить временное дополнение…» → `build/firefox/manifest.json`. В Firefox дополнение называется «Руки для Claude Code». Временное дополнение пропадает после перезапуска Firefox; постоянная установка будет, когда дополнение пройдёт подпись Mozilla.
3. Шаг 3 из установки выше (`claude mcp add …`) тот же самый.

Native-хост (`firefox/native-host.mjs`) заменяет приложение-контейнер Safari и умеет только одно: отдать расширению порт и токен из `~/.config/safari-hands/bridge.json`. Windows пока не поддерживается установщиком.

### Пример правила для `CLAUDE.md`

```
Сайты открывай в Safari через инструменты safari. Письма и сообщения отправляй только после моего «да» в чате.
```

## Чего здесь нет

- Нет кук, паролей, сетевых логов и произвольного JavaScript от агента.
- Нажатия программные (`isTrusted=false`), поэтому некоторые сайты их не примут.
- Интерфейс расширения пока только на русском.

## Соседний проект

[Мимо ВПН](https://github.com/svime85-code/safari-split-vpn) — выбранные сайты идут напрямую, мимо ВПН-туннеля: служба, команда и кнопка в Safari.

## Автор

Придумал, проверял на живой работе и доводил до ума **svime** вместе со своим братаном — **Claude** 🤝

## Лицензия

MIT — см. [LICENSE](LICENSE). Проект не связан с Anthropic и Apple. Claude и Safari — товарные знаки их владельцев.

---

<a id="english"></a>
# Safari Hands — hands for Claude Code in Safari (macOS)

A Safari extension plus a tiny MCP server. Together they let Claude Code work in **your** Safari: read pages, click, type, open and close tabs. It only works on tabs you let it into, and under locks hard-coded in the source.

> ⚠️ Hobby project, provided **as is, without warranty** (MIT). You are giving an AI access to your browser. Read "Locks" before installing.

## How it works

The bridge (`bridge/server.mjs`) is Node with no dependencies. It talks MCP over stdio to Claude Code and serves a WebSocket on `127.0.0.1:47290` with a fresh per-run token. The extension gets the port and token from its container app via native messaging. The app can read only `~/.config/safari-hands/`. The bridge takes Safari on the first command and releases it after 15 idle minutes (`SAFARI_HANDS_IDLE_MIN`), so several chats can share it. The "release" button frees it at once.

## Locks (defaults for everyone)

- **Tabs only by permission.** Use the extension button → "let Claude into this tab" or "into all tabs". Tabs Claude opened itself count as allowed.
- **Mail and messengers** open only through your button, and only on the site you allowed.
- **Banks, payments, crypto, password managers and account/login pages** are locked **permanently**.
- **Government sites** are locked. They unlock for 30 minutes with a master password that you set yourself in the popup. The password is stored as PBKDF2-SHA256 (600k iterations), with a growing back-off after wrong attempts. Locks close again after 30 minutes, when the Mac sleeps, or when you press "remove hands".
- **Payments.** Pay, transfer and purchase buttons and forms are never pressed, on any site.
- **Secret fields.** Passwords, SMS codes, cards and ID numbers are never typed.
- **Uploads** come only from `~/Downloads/SafariHands`: up to 5 files, 10 MB each.
- **Sending mail or messages only after your explicit "yes" in chat.** This is a Claude rule, so put it in your `CLAUDE.md`.

Site lists live in `extension/locks.js`. Permanently locked sites have no switch on purpose. If you change the code to unlock them, that is your own decision and your own risk.

## Install

You need macOS with Safari 17+, Xcode, Node 18+ and Claude Code.

1. Build and install the app (a free Apple ID works):
   ```bash
   BUNDLE_ID=com.yourname.safari-hands TEAM=<your Team ID> ./tools/install.sh
   ```
2. In Safari → Settings → Extensions, enable "Safari Hands" and allow it on all websites. You still let it into tabs one by one with the button.
3. Connect it to Claude Code:
   ```bash
   claude mcp add safari --scope user -- node /full/path/safari-hands/bridge/server.mjs
   ```
4. Restart your Claude Code chat. Open a site, then click the "H" button → let Claude into this tab.

### Apple signing

- **Building it yourself** works with a free Apple ID. Safari accepts an extension signed with your own Apple Development certificate on your own Mac, with no "Allow unsigned extensions" needed.
- **Shipping a ready-made app** to others needs the paid Apple Developer Program ($99/year). Use Developer ID signing plus notarization, which Safari 18.4+ accepts outside the App Store, or publish on the Mac App Store.
- Without a signature, the only option is Safari's developer setting "Allow unsigned extensions", which resets every time Safari restarts.

### Site memory

The extension popup has "⚙ Settings" with a "Remember this site" button. The hands store only the site's layout: labels of fields (e.g. "Search", "Message") and of control buttons ("Send message"). Page text, messages, times, addresses and numbers are never stored. The memo stays in this browser (extension storage) and is never sent anywhere; the chat receives it together with `read_page`. You can forget one site or all of them there, and "Show what is stored" shows everything.

### Firefox (beta)

The same extension code and bridge run in Firefox 140+ on macOS and Linux (tested on Firefox 161, macOS). No Xcode or Apple ID needed.

1. Build the extension and register the native host (writes only to your home folder):
   ```bash
   ./firefox/install.sh
   ```
2. Firefox → `about:debugging` → "This Firefox" → "Load Temporary Add-on…" → `build/firefox/manifest.json`. In Firefox the add-on is called "Руки для Claude Code" (Hands for Claude Code). A temporary add-on is removed when Firefox restarts; a permanent install will come once the add-on is signed by Mozilla.
3. Step 3 above (`claude mcp add …`) is the same.

The native host (`firefox/native-host.mjs`) replaces the Safari container app and does one thing only: it hands the extension the port and token from `~/.config/safari-hands/bridge.json`. The installer doesn't support Windows yet.

## Limitations

There is no access to cookies, passwords, network logs or arbitrary agent JavaScript. Clicks are synthetic (`isTrusted=false`), so some sites ignore them. The popup UI is currently in Russian only.

## Related

[safari-split-vpn](https://github.com/svime85-code/safari-split-vpn) — send chosen sites around your VPN tunnel on macOS: a service, a CLI and a Safari button (UI in Russian).

## Author

Dreamed up, battle-tested and polished by **svime** together with his bro — **Claude** 🤝

## License

MIT. Not affiliated with Anthropic or Apple. Claude and Safari are trademarks of their respective owners.
