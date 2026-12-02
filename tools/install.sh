#!/bin/zsh
# Собрать «Safari Hands» и поставить в /Applications.
#   BUNDLE_ID=com.yourname.safari-hands TEAM=<твой Team ID> ./tools/install.sh
# Team ID: Xcode → Settings → Accounts → твой Apple ID → Team (подойдёт бесплатный Personal Team).
# Свой идентификатор (обязательно, он должен быть уникальным): BUNDLE_ID=com.yourname.safari-hands
set -e
: ${BUNDLE_ID:?"укажи BUNDLE_ID=com.yourname.safari-hands"}
: ${TEAM:?"укажи TEAM=<Team ID> (см. комментарий в начале файла)"}

cd "$(dirname "$0")/../app/SafariHands"
xcodebuild -project SafariHands.xcodeproj -scheme SafariHands -configuration Release \
  -derivedDataPath ../../build -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$TEAM" BASE_BUNDLE_ID="$BUNDLE_ID" \
  build | grep -E "error|BUILD"
R=../../build/Build/Products/Release/SafariHands.app
codesign --verify --deep --strict "$R"
ditto "$R" /Applications/SafariHands.app
rm -rf "$R"
open /Applications/SafariHands.app
echo "Готово. Включи расширение: Safari → Настройки → Расширения → Safari Hands."
