#!/bin/sh
# Подключить Firefox к мостику (macOS и Linux): собрать расширение и прописать native-хост.
#   ./firefox/install.sh
# Ничего не ставит в систему: только файлы в домашней папке.
#   ~/.config/safari-hands/firefox-host.sh            — запуск хоста через ваш node
#   <папка Firefox>/NativeMessagingHosts/safari_hands.json — где хост лежит и какому расширению он отвечает
set -e
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Нужен Node 18+ (node не найден в PATH)"; exit 1; }

"$NODE" firefox/build.mjs
ID="$(grep -o '"id": *"[^"]*"' build/firefox/manifest.json | sed 's/.*"\([^"]*\)"$/\1/')"

case "$(uname -s)" in
  Darwin) DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts" ;;
  Linux)  DIR="$HOME/.mozilla/native-messaging-hosts" ;;
  *) echo "Эта ОС пока не поддерживается установщиком (Windows — см. README)"; exit 1 ;;
esac

CONF="$HOME/.config/safari-hands"
mkdir -p "$CONF" "$DIR"
chmod 700 "$CONF"

# Firefox запускает хост с урезанным PATH — поэтому node и путь к хосту прописываем полностью.
HOST="$CONF/firefox-host.sh"
cat > "$HOST" <<EOS
#!/bin/sh
exec "$NODE" "$ROOT/firefox/native-host.mjs"
EOS
chmod 700 "$HOST"

cat > "$DIR/safari_hands.json" <<EOS
{
  "name": "safari_hands",
  "description": "Safari Hands: port and token of the local bridge",
  "path": "$HOST",
  "type": "stdio",
  "allowed_extensions": ["$ID"]
}
EOS

echo "Native-хост: $DIR/safari_hands.json"
echo "Расширение: $ROOT/build/firefox"
echo "Дальше: Firefox → about:debugging → «Этот Firefox» → «Загрузить временное дополнение…» → build/firefox/manifest.json"
