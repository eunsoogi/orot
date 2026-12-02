// The simulator fixture bridge is available to Debug and explicitly flagged test builds only.
#if (DEBUG || OROT_TESTS) && targetEnvironment(simulator)
    import Foundation
    import OpenAIProvider
    import React

    /// Exposes synthetic auth return and offline account fixtures only to Simulator test builds.
    public extension OpenAIProviderModule {
        @objc(probeAuthSessionCancellation:rejecter:)
        func probeAuthSessionCancellation(
            resolver resolve: @escaping RCTPromiseResolveBlock,
            rejecter reject: @escaping RCTPromiseRejectBlock,
        ) {
            Task { @MainActor in
                do {
                    try await OpenAIProviderAuthCoordinator.shared.probeAuthSessionCancellation()
                    resolve("verified")
                } catch {
                    reject("AUTH_SESSION_CANCEL_PROBE_FAILED", "Synthetic browser cancellation failed.", nil)
                }
            }
        }

        @objc(prepareSyntheticFixture:resolver:rejecter:)
        func prepareSyntheticFixture(
            _ scenario: String,
            resolver resolve: @escaping RCTPromiseResolveBlock,
            rejecter reject: @escaping RCTPromiseRejectBlock,
        ) {
            if scenario == "authSessionReturn" {
                Task { @MainActor in
                    do {
                        // Exercise callback capture without exchanging the synthetic OAuth code.
                        try await OpenAIProviderAuthCoordinator.shared.probeAuthSessionReturn()
                        try restoreSyntheticAccountAfterAuthReturn()
                        resolve(["authSessionReturn": "verified"] as NSDictionary)
                    } catch {
                        reject("AUTH_SESSION_RETURN_PROBE_FAILED", "Synthetic browser return failed.", nil)
                    }
                }
                return
            }
            guard let value = ChatGPTPlanSimulatorFixture.Scenario(rawValue: scenario) else {
                reject("INVALID_FIXTURE_SCENARIO", "Unknown synthetic fixture scenario.", nil)
                return
            }
            do {
                fixtureLock.lock()
                defer { fixtureLock.unlock() }
                if let simulatorFixture {
                    simulatorFixture.select(value)
                } else {
                    simulatorFixture = try ChatGPTPlanSimulatorFixture(scenario: value)
                }
                resolve(["issuedClientID": ChatGPTPlanSimulatorFixture.issuedClientID] as NSDictionary)
            } catch {
                reject("SYNTHETIC_FIXTURE_FAILED", "Synthetic ChatGPT state could not be prepared.", nil)
            }
        }

        @objc(restoreSyntheticAccountForSignIn:rejecter:)
        func restoreSyntheticAccountForSignIn(
            _ resolve: @escaping RCTPromiseResolveBlock,
            rejecter reject: @escaping RCTPromiseRejectBlock,
        ) {
            do {
                fixtureLock.lock()
                defer { fixtureLock.unlock() }
                let fixture: ChatGPTPlanSimulatorFixture
                if let simulatorFixture {
                    fixture = simulatorFixture
                } else {
                    fixture = try ChatGPTPlanSimulatorFixture(scenario: .completed)
                    simulatorFixture = fixture
                }
                try fixture.restoreSyntheticAccountForSignIn()
                resolve(nil)
            } catch {
                reject("SYNTHETIC_FIXTURE_RESTORE_FAILED", "Synthetic ChatGPT sign-in could not be restored.", nil)
            }
        }

        @objc(removeSyntheticFixture:rejecter:)
        func removeSyntheticFixture(
            _ resolve: @escaping RCTPromiseResolveBlock,
            rejecter reject: @escaping RCTPromiseRejectBlock,
        ) {
            fixtureLock.lock()
            let activeFixture = simulatorFixture
            simulatorFixture = nil
            fixtureLock.unlock()
            do {
                if let activeFixture {
                    try activeFixture.remove()
                } else {
                    let persistedFixture = try ChatGPTPlanSimulatorFixture(scenario: .completed)
                    try persistedFixture.remove()
                }
                resolve(nil)
            } catch {
                reject("SYNTHETIC_FIXTURE_CLEANUP_FAILED", "Synthetic ChatGPT state could not be removed.", nil)
            }
        }

        private func restoreSyntheticAccountAfterAuthReturn() throws {
            fixtureLock.lock()
            defer { fixtureLock.unlock() }
            let fixture: ChatGPTPlanSimulatorFixture
            if let simulatorFixture {
                fixture = simulatorFixture
                fixture.select(.completed)
            } else {
                fixture = try ChatGPTPlanSimulatorFixture(scenario: .completed)
                simulatorFixture = fixture
            }
            try fixture.restoreSyntheticAccountForSignIn()
        }
    }
#endif

#if OROT_TESTS && targetEnvironment(simulator)
    import CoreGraphics
    import ImageIO

    /// Use an offline Simulator transport with the stock request and response parsers.
    enum OwnedSentPhotoTransportFixture {
        static var requested: Bool {
            let preferences = UserDefaults.standard
            return preferences.string(forKey: "OROT_TEST_PROFILE") == "core"
                && preferences.string(forKey: "OROT_E2E_PROBE") == "medical-document-import"
                && preferences.string(forKey: "OROT_TEST_SENT_PHOTO") == "synthetic"
        }

        static let client: ChatGPTOAuthClient = {
            let config = URLSessionConfiguration.ephemeral
            config.urlCache = nil
            config.httpCookieStorage = nil
            config.httpShouldSetCookies = false
            config.protocolClasses = [OwnedSentPhotoFixtureURLProtocol.self]
            // The existing fixture provisions this dedicated account and store before App mounts.
            return ChatGPTOAuthClient(session: URLSession(configuration: config), credentialStore:
                KeychainChatGPTCredentialStore(service: "com.orot.provider.openai.simulator-fixture"))
        }()
    }

    private final class OwnedSentPhotoFixtureURLProtocol: URLProtocol {
        /// Claim unknown routes too. No request from this client can fall through to the network.
        override class func canInit(with _: URLRequest) -> Bool {
            true
        }

        override class func canonicalRequest(for request: URLRequest) -> URLRequest {
            request
        }

        override func stopLoading() {
            PendingSentPhotoFixture.current?.cancel(self)
        }

        override func startLoading() {
            guard let url = request.url else { return }
            guard url.scheme == "https", url.host == "api.openai.com",
                  request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic-access-token"
            else { return respond(url, status: 403, body: "{}") }
            if request.httpMethod == "GET", url.path == "/v1/models" {
                return respond(url, status: 200, body: #"{"models":[{"slug":"gpt-6.2-sol","display_name":"Synthetic Photo","visibility":"list"}]}"#)
            }
            guard request.httpMethod == "POST", url.path == "/v1/responses",
                  PendingSentPhotoFixture.admit(self, valid: Self.matchesExactSend(request))
            else { return respond(url, status: 400, body: #"{"error":{"code":"unexpected_synthetic_photo_request"}}"#) }
            let receipt = { self.respond(url, status: 200, body: """
            event: response.output_text.delta
            data: {"type":"response.output_text.delta","delta":"Synthetic photo receipt"}

            event: response.completed
            data: {"type":"response.completed","response":{"status":"completed","output_text":"Synthetic photo receipt"}}


            """, contentType: "text/event-stream") }
            if let fixture = PendingSentPhotoFixture.current {
                if !fixture.hold(self, respond: receipt) {
                    respond(url, status: 409, body: "{}")
                }
            } else {
                receipt()
            }
        }

        private static func matchesExactSend(_ request: URLRequest) -> Bool {
            guard let bytes = request.httpBody ?? bodyStream(request.httpBodyStream),
                  let payload = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
                  payload["model"] as? String == "gpt-6.2-sol",
                  payload["store"] as? Bool == false, payload["stream"] as? Bool == true,
                  let input = payload["input"] as? [[String: Any]], input.count == 1,
                  input[0]["role"] as? String == "user",
                  let parts = input[0]["content"] as? [[String: String]], (2 ... 3).contains(parts.count),
                  parts[0]["type"] == "input_text", matchesColor(parts[1], red: true)
            else { return false }
            if PendingSentPhotoFixture.current != nil {
                return (parts.count == 2 && parts[0]["text"] == "Synthetic pending red") ||
                    (parts.count == 3 && parts[0]["text"] == PendingSentPhotoFixture.groupCaption && matchesColor(parts[2], red: false))
            }
            return parts.count == 2 && parts[0]["text"] == "Synthetic red photo"
        }

        /// Validate the transformed JPEGs in the actual provider body.
        private static func matchesColor(_ part: [String: String], red: Bool) -> Bool {
            let prefix = "data:image/jpeg;base64,"
            guard part["type"] == "input_image",
                  let uri = part["image_url"], uri.hasPrefix(prefix),
                  let bytes = Data(base64Encoded: String(uri.dropFirst(prefix.count))),
                  let source = CGImageSourceCreateWithData(bytes as CFData, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
                  let center = image.cropping(to: CGRect(x: image.width / 2, y: image.height / 2, width: 1, height: 1)),
                  let pixel = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8,
                                        bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
                  let channels = pixel.data?.assumingMemoryBound(to: UInt8.self) else { return false }
            pixel.draw(center, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return channels[red ? 0 : 2] > 160 && channels[1] < 95 && channels[red ? 2 : 0] < 95
        }

        private static func bodyStream(_ stream: InputStream?) -> Data? {
            guard let stream else { return nil }
            stream.open()
            defer { stream.close() }
            var bytes = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while bytes.count <= 6 * 1024 * 1024 {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count == 0 {
                    return bytes
                }
                if count < 0 {
                    return nil
                }
                bytes.append(contentsOf: buffer.prefix(count))
            }
            return nil
        }

        private func respond(_ url: URL, status: Int, body: String, contentType: String = "application/json") {
            guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                                                 headerFields: ["Content-Type": contentType]) else { return }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
#endif
