import Foundation

// JSON lines on stdin/stdout stand in for the React Native module. Requests go to the
// shipping `AppleFoundationModelsSession.generate` and `.stream` exactly as
// `AppleFoundationModelsModule` forwards them; stream packets keep the module's shape.
// `--availability` prints the bridge's availability and exits 0 only when available.

/// The shipping session file extends the React Native module; the host has none.
public final class AppleFoundationModelsModule: NSObject {}

/// The app's protection epoch comes from Objective-C; Conversation turns are not Daily runs.
func OrotAppleProtectionEpoch() -> String {
    "1"
}

@available(macOS 27.0, *)
private final class HostServer: @unchecked Sendable {
    private let module = AppleFoundationModelsModule()
    private let outputLock = NSLock()
    private let lock = NSLock()
    private var tasks: [String: Task<Void, Never>] = [:]

    func write(_ value: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return }
        outputLock.lock(); defer { outputLock.unlock() }
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([0x0A]))
    }

    private func failure(_ error: Error) -> [String: Any] {
        let value = appleFoundationModelsNativeFailure(error)
        var result: [String: Any] = ["message": value.localizedDescription]
        if let code = value.userInfo["code"] as? String {
            result["code"] = code
        }
        if let status = value.userInfo["status"] as? String {
            result["status"] = status
        }
        return result
    }

    private func track(_ requestId: String, _ operation: @escaping @Sendable () async -> Void) {
        let task = Task { await HostProbe.$bridgeRequestId.withValue(requestId) { await operation() } }
        lock.lock(); tasks[requestId] = task; lock.unlock()
    }

    private func untrack(_ requestId: String) {
        lock.lock(); tasks.removeValue(forKey: requestId); lock.unlock()
    }

    func handle(_ message: [String: Any]) {
        let id = message["id"] as? String ?? ""
        switch message["op"] as? String {
        case "availability":
            write(["id": id, "result": AppleFoundationModelsSession.availability()])
        case "generate":
            guard let requestId = message["requestId"] as? String, let payload = message["payload"] as? [String: Any] else { return }
            track(requestId) { [self] in
                do {
                    let result = try await AppleFoundationModelsSession.generate(payload as NSDictionary, requestId: requestId)
                    write(["id": id, "result": result])
                } catch {
                    write(["id": id, "error": failure(error)])
                }
                untrack(requestId)
            }
        case "stream":
            guard let requestId = message["requestId"] as? String, let payload = message["payload"] as? [String: Any] else { return }
            track(requestId) { [self] in
                let event: ([String: Any]) -> Void = { packet in
                    self.write(["event": ["requestId": requestId, "packet": packet]])
                }
                do {
                    let response = try await AppleFoundationModelsSession.stream(payload as NSDictionary, requestId: requestId) { current in
                        if Task.isCancelled {
                            return false
                        }
                        event(["type": "snapshot", "text": current])
                        return true
                    }
                    if let response {
                        event(["type": "completed", "response": response])
                    }
                } catch {
                    if Task.isCancelled {
                        event(["type": "cancelled"])
                    } else {
                        var packet = failure(error)
                        packet["type"] = "error"
                        event(packet)
                    }
                }
                untrack(requestId)
            }
        case "cancel":
            guard let requestId = message["requestId"] as? String else { return }
            AppleNativeToolRegistry.shared.cancel(requestId)
            lock.lock(); let task = tasks.removeValue(forKey: requestId); lock.unlock()
            task?.cancel()
        case "releaseKeptConversation":
            AppleKeptConversation.slot.release()
        case "drain":
            let timeout = message["timeoutMs"] as? Double ?? 120_000
            let countLater = message["countLater"] as? Bool ?? false
            Task { [self] in
                await write(["id": id, "result": ["requests": HostProbe.drain(timeoutMs: timeout, countLater: countLater)]])
            }
        case "countInputs":
            Task { [self] in
                await write(["id": id, "result": ["requests": HostProbe.countInputs()]])
            }
        case "countTokens":
            // The app may pack several requests concurrently. Keep each promise's
            // ID, and never open a generation or add usage for a count.
            guard let pieces = message["pieces"] as? [Any] else {
                write(["id": id, "error": ["code": "INVALID_REQUEST", "message": "Missing token count pieces."]])
                return
            }
            module.countTokens(pieces, resolver: { [self] result in
                guard let counts = result as? [Int], counts.count == pieces.count else {
                    write(["id": id, "error": ["code": "INVALID_RESPONSE", "message": "Invalid token count result."]])
                    return
                }
                write(["id": id, "result": counts])
            }, rejecter: { [self] code, message, error in
                var details = error.map(failure) ?? [:]
                if let code {
                    details["code"] = code
                }
                if let message {
                    details["message"] = message
                }
                write(["id": id, "error": details])
            })
        default:
            write(["id": id, "error": ["code": "INVALID_REQUEST", "message": "Unknown host operation."]])
        }
    }
}

@main
enum AppleConversationTurnHost {
    static func main() async {
        guard #available(macOS 27.0, *) else {
            FileHandle.standardError.write(Data("macOS 27 or later is required.\n".utf8))
            exit(3)
        }
        if CommandLine.arguments.contains("--availability") {
            let status = AppleFoundationModelsSession.availability()
            let data = (try? JSONSerialization.data(withJSONObject: status, options: [.sortedKeys])) ?? Data()
            FileHandle.standardOutput.write(data + Data([0x0A]))
            exit(status["status"] as? String == "available" ? 0 : 3)
        }
        let server = HostServer()
        let lines = AsyncStream<Data> { continuation in
            Thread.detachNewThread {
                while let line = readLine(strippingNewline: true) {
                    continuation.yield(Data(line.utf8))
                }
                continuation.finish()
            }
        }
        for await line in lines {
            guard let message = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
            server.handle(message)
        }
    }
}
