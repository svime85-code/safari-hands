//
//  SafariWebExtensionHandler.swift — нативная часть «Safari Hands».
//  Умеет ровно одно: на {cmd: "bridge"} отдать расширению порт и токен мостика
//  из ~/.config/safari-hands/bridge.json. Токен в журнал не пишется.
//

import SafariServices
import os.log

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    private let log = OSLog(subsystem: "org.example.safari-hands", category: "native")

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let message = request?.userInfo?[SFExtensionMessageKey] as? [String: Any]

        var reply: [String: Any] = [:]
        if (message?["cmd"] as? String) == "bridge" {
            reply = readBridge() ?? ["error": "нет мостика"]
        } else {
            reply = ["error": "неизвестная команда"]
        }

        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: reply]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    private func readBridge() -> [String: Any]? {
        // В песочнице homeDirectoryForCurrentUser указывает в контейнер — берём настоящий дом.
        guard let pw = getpwuid(getuid()), let dir = pw.pointee.pw_dir else { return nil }
        let home = String(cString: dir)
        let url = URL(fileURLWithPath: home).appendingPathComponent(".config/safari-hands/bridge.json")
        guard let data = try? Data(contentsOf: url),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let port = obj["port"] as? Int, (1024...65535).contains(port),
              let token = obj["token"] as? String, token.count == 64
        else {
            os_log(.info, log: log, "файл мостика не найден или испорчен")
            return nil
        }
        return ["port": port, "token": token]
    }
}
