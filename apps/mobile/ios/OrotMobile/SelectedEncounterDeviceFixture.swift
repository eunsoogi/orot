#if OROT_TESTS && targetEnvironment(simulator)
    import Foundation
    import OpenAIProvider
    import Security

    /// Fixture setup owns an empty Simulator installation. The approved input
    /// still crosses the stock JS adapter and real canonical issuer.
    @MainActor
    enum SelectedEncounterDeviceFixture {
        private static let preferences = UserDefaults.standard
        private static var prepared = 0
        private static var held: CheckedContinuation<Void, Never>?
        private static var initialized = false
        private static var holdNext = false
        private static var heldDetailProgress = false
        private static var revokeOnArm = false
        private static var revoked = false
        private static var armCalls = 0
        private static var armed = 0
        private static var retired = 0
        private static var completed = 0

        static var source: String? {
            guard preferences.string(forKey: "OROT_TRANSCRIPTION_PROBE_MODE") == "selected-encounter-native",
                  let token = preferences.string(forKey: "OROT_REVIEW_FIXTURE"),
                  UUID(uuidString: token) != nil
            else { return nil }
            return "synthetic-selected-encounter-\(token)"
        }

        static func accepts(_ value: Data, source: String) -> Bool {
            if SelectedEncounterDetailResponse.enabled {
                return [9, 65].contains { value == Data("\(source):\($0)".utf8) }
            }
            return value == Data(source.utf8)
        }

        private static func keychainQuery(service: String, account: String) -> [String: Any] {
            [kSecClass as String: kSecClassGenericPassword,
             kSecAttrService as String: service, kSecAttrAccount as String: account]
        }

        private static var settingsQuery: [String: Any] {
            keychainQuery(service: "com.orot.mobile.settings-consent-authority.v1.conversation",
                          account: "settings-consent-authority")
        }

        private static func randomHex() -> String {
            UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
                + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        }

        static func seedReadyFile() -> Bool {
            guard source != nil, !initialized else { return false }
            let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
            let file = library.appendingPathComponent("orot-secure.db")
            let paths = [file.path, file.path + "-shm", file.path + "-wal"]
            let services = [
                ("com.orot.mobile.database-encryption-key.v1", "database"),
                ("com.orot.mobile.database-initialization.v1", "state"),
            ]
            let queries = services.map { keychainQuery(service: $0.0, account: $0.1) }
            let setupQueries = queries + [
                keychainQuery(service: "com.orot.mobile.provider-selection.v1", account: "provider-selection"),
                keychainQuery(service: "com.orot.mobile.chatgpt-consent-credential.v1", account: "chatgpt-consent-credential"),
                settingsQuery,
            ]
            guard paths.allSatisfy({ !FileManager.default.fileExists(atPath: $0) }),
                  setupQueries.allSatisfy({ SecItemCopyMatching($0 as CFDictionary, nil) == errSecItemNotFound })
            else { return false }

            // The key belongs only to the disposable fixture database. Schema
            // migrations and ready publication run through ordinary startup.
            let key = randomHex()
            guard OrotCreateSelectedEncounterFixtureFile(library.path, key) else { return false }
            do {
                try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: file.path)
            } catch {
                paths.forEach { try? FileManager.default.removeItem(atPath: $0) }
                return false
            }
            var written: [[String: Any]] = []
            for (query, value) in zip(queries, [key, "ready"]) {
                var item = query
                item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
                item[kSecValueData as String] = Data(value.utf8)
                guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
                    written.forEach { SecItemDelete($0 as CFDictionary) }
                    paths.forEach { try? FileManager.default.removeItem(atPath: $0) }
                    return false
                }
                written.append(query)
            }
            initialized = true
            return true
        }

        static func client(using store: any ChatGPTCredentialStore) -> ChatGPTOAuthClient {
            let configuration = URLSessionConfiguration.ephemeral
            // Claim every request. The fixture has no URL fallback even on an unexpected route.
            configuration.protocolClasses = [SelectedEncounterFixtureURLProtocol.self]
            return ChatGPTOAuthClient(session: URLSession(configuration: configuration), credentialStore: store)
        }

        static func holdForDetailProgress(_ claim: SelectedEncounterPageClaim) async {
            guard SelectedEncounterDetailResponse.enabled, let source,
                  claim.source == Data("\(source):65".utf8), !heldDetailProgress, held == nil,
                  SelectedEncounterDetailResponse.shared.report()["65"] == [8]
            else { return }
            // Pause before issuance so observing the first completed page does not spend the next permit.
            heldDetailProgress = true
            await withCheckedContinuation { held = $0 }
        }

        static func observePrepared() async {
            guard source != nil else { return }
            prepared += 1
            if holdNext, held == nil {
                holdNext = false
                await withCheckedContinuation { held = $0 }
            }
        }

        static func hold() {
            holdNext = true
        }

        static func queueRevocation() {
            revokeOnArm = true
        }

        static func applyQueuedRevocation() -> Bool {
            guard source != nil, revokeOnArm else { return true }
            revokeOnArm = false
            // Mutate the actual durable Settings witness after JS has admitted
            // the page. The unmodified issuer must reject the old generation.
            let value: [String: Any] = [
                "version": 1,
                "status": "revoked",
                "generation": randomHex(),
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: value) else { return false }
            let attributes = [kSecValueData as String: data]
            revoked = SecItemUpdate(settingsQuery as CFDictionary, attributes as CFDictionary) == errSecSuccess
            return revoked
        }

        static func observeArm(_ started: Bool) {
            guard source != nil else { return }
            armCalls += 1
            if started {
                armed += 1
            }
        }

        static func observeCompletion(_ terminal: String?) {
            if source != nil, let terminal,
               terminal == "fixture-terminal" || SelectedEncounterDetailResponse.enabled
            {
                completed += 1
            }
        }

        static func observeRetirement() {
            if source != nil {
                retired += 1
            }
        }

        static func release() {
            let waiter = held
            held = nil
            waiter?.resume()
        }

        static func report() -> [String: Any] {
            let counts = SelectedEncounterFixtureURLProtocol.counts
            return ["prepared": prepared, "held": held != nil, "starts": counts.starts,
                    "unexpected": counts.unexpected, "armCalls": armCalls,
                    "armed": armed, "retired": retired, "revoked": revoked, "completed": completed,
                    "widths": SelectedEncounterDetailResponse.shared.report()]
        }
    }

    private final class SelectedEncounterFixtureURLProtocol: URLProtocol, @unchecked Sendable {
        private final class Counts: @unchecked Sendable {
            private let lock = NSLock()
            private var starts = 0
            private var unexpected = 0

            func record(valid: Bool) {
                lock.withLock {
                    if valid {
                        starts += 1
                    } else {
                        unexpected += 1
                    }
                }
            }

            func read() -> (starts: Int, unexpected: Int) {
                lock.withLock { (starts, unexpected) }
            }
        }

        private static let counter = Counts()
        static var counts: (starts: Int, unexpected: Int) {
            counter.read()
        }

        override class func canInit(with _: URLRequest) -> Bool {
            true
        }

        override class func canonicalRequest(for request: URLRequest) -> URLRequest {
            request
        }

        override func startLoading() {
            guard let url = request.url, request.httpMethod == "POST", url.path == "/v1/responses",
                  request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic-access-token"
            else {
                Self.counter.record(valid: false)
                client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
                return
            }
            let text = SelectedEncounterDetailResponse.enabled
                ? SelectedEncounterDetailResponse.shared.terminalText(for: request)
                : "fixture-terminal"
            let event: [String: Any] = ["type": "response.completed",
                                        "response": ["status": "completed", "output_text": text ?? ""]]
            guard text != nil, let data = try? JSONSerialization.data(withJSONObject: event) else {
                Self.counter.record(valid: false)
                client?.urlProtocol(self, didFailWithError: URLError(.cannotParseResponse))
                return
            }
            Self.counter.record(valid: true)
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                           headerFields: ["Content-Type": "text/event-stream"])!
            let body = Data("event: response.completed\ndata: \(String(decoding: data, as: UTF8.self))\n\n".utf8)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        }

        override func stopLoading() {}
    }
#endif
