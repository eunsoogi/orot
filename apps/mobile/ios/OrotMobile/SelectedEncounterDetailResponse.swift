#if OROT_TESTS && targetEnvironment(simulator)
    import Foundation

    /// Replies are driven by the inert HTTP request. A foreign, missing,
    /// reordered, repeated or stale segment stops the fixture rather than
    /// making a canned result look like successful transport.
    final class SelectedEncounterDetailResponse: @unchecked Sendable {
        static let shared = SelectedEncounterDetailResponse()
        private let lock = NSLock()
        private var consumed: [Int: Int] = [:]
        private var widths: [String: [Int]] = [:]
        private let terminal = "합성약을 논의하고 추적 방문을 계획해요."

        static var enabled: Bool {
            UserDefaults.standard.bool(forKey: "OROT_SELECTED_ENCOUNTER_DETAIL")
        }

        static func accepts(_ value: Data, source: String) -> Bool {
            if enabled {
                return [9, 65].contains { value == Data("\(source):\($0)".utf8) }
            }
            return value == Data(source.utf8)
        }

        func report() -> [String: [Int]] {
            lock.withLock { widths }
        }

        func terminalText(for request: URLRequest) -> String? {
            guard let token = UserDefaults.standard.string(forKey: "OROT_REVIEW_FIXTURE"),
                  UUID(uuidString: token) != nil,
                  let bytes = Self.readBody(request),
                  let payload = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
                  payload["model"] as? String == "gpt-synthetic",
                  let input = payload["input"] as? [[String: String]],
                  let transcript = input.first?["content"],
                  let object = (try? JSONSerialization.jsonObject(with: Data(transcript.utf8))) as? [String: Any],
                  let segments = object["segments"] as? [[String: Any]],
                  let source = segments.first?["transcriptId"] as? String
            else { return nil }

            return lock.withLock {
                for count in [9, 65] {
                    let prefix = "synthetic-selected-encounter-\(token):\(count):segment:"
                    guard source.hasPrefix(prefix) else { continue }
                    let start = consumed[count, default: 0]
                    let end = min(start + 8, count)
                    guard start < end, segments.count == end - start else { return nil }
                    for (ordinal, row) in zip(start ..< end, segments) {
                        let revision = ordinal == count - 1 ? 2 : 1
                        let text = revision == 2 ? terminal : "합성 전사 \(ordinal + 1)."
                        let id = "\(prefix)\(ordinal):r\(revision)"
                        guard row["id"] as? String == id, row["revision"] as? Int == revision,
                              row["text"] as? String == text else { return nil }
                    }

                    let finalID = "\(prefix)\(count - 1):r2"
                    let candidates = end == count ? terminalCandidates(finalID) : []
                    let response: [String: Any] = ["type": "result", "value": ["candidates": candidates],
                                                   "citations": end == count ? [finalID] : []]
                    guard let encoded = try? JSONSerialization.data(withJSONObject: response) else { return nil }
                    consumed[count] = end
                    widths[String(count), default: []].append(segments.count)
                    return String(decoding: encoded, as: UTF8.self)
                }
                return nil
            }
        }

        private func terminalCandidates(_ id: String) -> [[String: Any]] {
            let evidence: [[String: Any]] = [
                ["segmentId": id, "startOffset": 0, "endOffset": terminal.utf16.count, "quote": terminal],
            ]
            return [
                ["kind": "medication", "speaker": "unknown", "text": "합성약", "evidence": evidence],
                ["kind": "plan", "speaker": "unknown", "text": "추적 방문", "evidence": evidence],
            ]
        }

        private static func readBody(_ request: URLRequest) -> Data? {
            if let data = request.httpBody, !data.isEmpty {
                return data
            }
            guard let stream = request.httpBodyStream else { return nil }
            stream.open()
            defer { stream.close() }
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = buffer.withUnsafeMutableBufferPointer { pointer in
                    stream.read(pointer.baseAddress!, maxLength: pointer.count)
                }
                if count < 0 {
                    return nil
                }
                if count == 0 {
                    break
                }
                data.append(contentsOf: buffer.prefix(count))
                if data.count > 2_000_000 {
                    return nil
                }
            }
            return data
        }
    }
#endif
