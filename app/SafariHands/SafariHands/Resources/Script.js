function show(enabled, useSettingsInsteadOfPreferences) {
    if (useSettingsInsteadOfPreferences) {
        document.getElementsByClassName('state-on')[0].innerText = "Расширение «Safari Hands» включено. Выключить: Safari → Настройки → Расширения.";
        document.getElementsByClassName('state-off')[0].innerText = "Расширение «Safari Hands» выключено. Включить: Safari → Настройки → Расширения.";
        document.getElementsByClassName('state-unknown')[0].innerText = "Включить «Safari Hands»: Safari → Настройки → Расширения.";
        document.getElementsByClassName('open-preferences')[0].innerText = "Закрыть и открыть настройки Safari…";
    }

    if (typeof enabled === "boolean") {
        document.body.classList.toggle(`state-on`, enabled);
        document.body.classList.toggle(`state-off`, !enabled);
    } else {
        document.body.classList.remove(`state-on`);
        document.body.classList.remove(`state-off`);
    }
}

function openPreferences() {
    webkit.messageHandlers.controller.postMessage("open-preferences");
}

document.querySelector("button.open-preferences").addEventListener("click", openPreferences);
