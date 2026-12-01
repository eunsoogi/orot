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
        private static let terminal = "합성약을 논의하고 추적 방문을 계획해요."

        private struct Segment: Equatable {
            let transcriptId: String
            let revision: Int
            let text: String
            var id: String {
                "\(transcriptId):r\(revision)"
            }
        }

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

        /// Admit only the fixture's expected page before constructing a task.
        /// Observing admission does not consume a page that might be cancelled.
        static func admitsFixtureRequest(_ request: URLRequest, source: String, detail: Bool) -> Bool {
            guard request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic-access-token",
                  request.httpBody != nil,
                  let segments = fixtureSegments(for: request)
            else { return false }
            if detail {
                return shared.lock.withLock { shared.nextDetailPage(segments, source: source) != nil }
            }
            func matchesPage(_ expected: [Segment]) -> Bool {
                stride(from: 0, to: expected.count, by: 8).contains { start in
                    segments.elementsEqual(expected[start ..< min(start + 8, expected.count)])
                }
            }
            let first = Segment(transcriptId: "\(source):segment", revision: 1, text: "합성약 5 mg을 논의했어요. 다음 주 기록을 확인해요.")
            return matchesPage([first] + (1 ... 8).map {
                Segment(transcriptId: "\(source):tail:\($0)", revision: 1, text: "합성 경과를 확인했어요.")
            })
        }

        private static func detailSegment(prefix: String, count: Int, ordinal: Int) -> Segment {
            let final = ordinal == count - 1
            return Segment(transcriptId: "\(prefix)\(ordinal)", revision: final ? 2 : 1,
                           text: final ? terminal : "합성 전사 \(ordinal + 1).")
        }

        private static func fixtureSegments(for request: URLRequest) -> [Segment]? {
            guard let bytes = readBody(request),
                  let payload = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
                  payload["model"] as? String == "gpt-synthetic",
                  let input = payload["input"] as? [[String: String]],
                  let transcript = input.first?["content"],
                  let object = (try? JSONSerialization.jsonObject(with: Data(transcript.utf8))) as? [String: Any],
                  let rows = object["segments"] as? [[String: Any]], (1 ... 8).contains(rows.count)
            else { return nil }
            let segments = rows.compactMap { row -> Segment? in
                guard let transcriptId = row["transcriptId"] as? String,
                      let revision = row["revision"] as? Int, let text = row["text"] as? String
                else { return nil }
                let segment = Segment(transcriptId: transcriptId, revision: revision, text: text)
                return row["id"] as? String == segment.id ? segment : nil
            }
            return segments.count == rows.count ? segments : nil
        }

        func terminalText(for request: URLRequest) -> String? {
            guard let token = UserDefaults.standard.string(forKey: "OROT_REVIEW_FIXTURE"),
                  UUID(uuidString: token) != nil,
                  let segments = Self.fixtureSegments(for: request)
            else { return nil }

            return lock.withLock {
                let source = "synthetic-selected-encounter-\(token)"
                guard let (count, end) = nextDetailPage(segments, source: source) else { return nil }
                let finalID = "\(source):\(count):segment:\(count - 1):r2"
                let candidates = end == count ? terminalCandidates(finalID) : []
                let response: [String: Any] = ["type": "result", "value": ["candidates": candidates],
                                               "citations": end == count ? [finalID] : []]
                guard let encoded = try? JSONSerialization.data(withJSONObject: response) else { return nil }
                consumed[count] = end
                widths[String(count), default: []].append(segments.count)
                return String(decoding: encoded, as: UTF8.self)
            }
        }

        /// The caller holds the fixture lock. Both the preflight and the
        /// actual response compare against the same unconsumed offset.
        private func nextDetailPage(_ segments: [Segment], source: String) -> (count: Int, end: Int)? {
            for count in [9, 65] {
                let prefix = "\(source):\(count):segment:"
                let start = consumed[count, default: 0]
                let end = min(start + 8, count)
                guard start < end, segments.count == end - start else { continue }
                let expected = (start ..< end).map {
                    Self.detailSegment(prefix: prefix, count: count, ordinal: $0)
                }
                if segments == expected {
                    return (count, end)
                }
            }
            return nil
        }

        private func terminalCandidates(_ id: String) -> [[String: Any]] {
            let evidence: [[String: Any]] = [
                ["segmentId": id, "startOffset": 0, "endOffset": Self.terminal.utf16.count, "quote": Self.terminal],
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
