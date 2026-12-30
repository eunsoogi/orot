#if OROT_TESTS && targetEnvironment(simulator)
    import Foundation

    /// Only the explicitly launched disposable Core photo journey may access
    /// this reply script. The existing offline client owns every URL, including
    /// unrecognized routes; normal provider transport is never used here.
    enum OwnedDietDayPhotoFixture {
        static var requested: Bool {
            let preferences = UserDefaults.standard
            return preferences.string(forKey: "OROT_TEST_PROFILE") == "core"
                && preferences.string(forKey: "OROT_E2E_PROBE") == "medical-document-import"
                && preferences.string(forKey: "OROT_TEST_DAY_PHOTO") == "synthetic"
                && preferences.object(forKey: "OROT_TEST_SENT_PHOTO") == nil
                && session != nil
        }

        private static var session: UUID? {
            UserDefaults.standard.string(forKey: "OROT_TEST_DAY_PHOTO_SESSION").flatMap(UUID.init(uuidString:))
        }

        struct Reply {
            let status: Int
            let body: String
            let contentType: String
        }

        private final class State: @unchecked Sendable {
            let lock = NSLock()
            var food = Set<String>()
            var remaining: String?
            var retried = false
            var rejected = 0
            var catalogReads = 0
        }

        private static let state = State()

        /// One three-photo success and one failed singleton can arrive in either order.
        /// On explicit reclassification only that same unregistered singleton may succeed.
        static func reply(_ request: URLRequest, bytes: Data?) -> Reply {
            state.lock.withLock {
                guard request.url?.scheme == "https", request.url?.host == "api.openai.com",
                      request.value(forHTTPHeaderField: "Authorization") == "Bearer synthetic-access-token"
                else { return reject() }
                if request.httpMethod == "GET", request.url?.path == "/v1/models" {
                    state.catalogReads += 1
                    recordReceipt()
                    return Reply(status: 200, body: #"{"models":[{"slug":"gpt-6.2-sol","display_name":"Synthetic Photo","visibility":"list"}]}"#,
                                 contentType: "application/json")
                }
                guard request.httpMethod == "POST", request.url?.path == "/v1/responses",
                      let bytes, let payload = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                      let colors = admittedColors(payload)
                else { return reject() }
                let answer: String
                if colors.count == 3, state.food.isEmpty,
                   state.remaining.map({ !colors.contains($0) }) ?? true
                {
                    state.food = Set(colors)
                    answer = #"{"decisions":["food","food","food"]}"#
                } else if colors.count == 1, let color = colors.first, !state.food.contains(color) {
                    if state.remaining == nil {
                        state.remaining = color
                        // Valid terminal transport, invalid classification answer; no provider error or fallback.
                        answer = #"{"decisions":[]}"#
                    } else if state.remaining == color, state.food.count == 3, !state.retried {
                        state.retried = true
                        answer = #"{"decisions":["food"]}"#
                    } else {
                        return reject()
                    }
                } else {
                    return reject()
                }
                recordReceipt()
                return Reply(status: 200, body: eventStream(answer), contentType: "text/event-stream")
            }
        }

        private static func admittedColors(_ payload: [String: Any]) -> [String]? {
            guard payload["model"] as? String == "gpt-6.2-sol",
                  payload["store"] as? Bool == false, payload["stream"] as? Bool == true,
                  let input = payload["input"] as? [[String: Any]], input.count == 1,
                  input[0]["role"] as? String == "user",
                  let parts = input[0]["content"] as? [[String: String]], [2, 4].contains(parts.count),
                  parts[0]["type"] == "input_text",
                  let prompt = parts[0]["text"],
                  prompt.hasPrefix("음식 사진인가?"),
                  prompt.contains("정확히 \(parts.count - 1)개의 문자열 배열")
            else { return nil }
            let colors = parts.dropFirst().compactMap(color)
            guard colors.count == parts.count - 1, Set(colors).count == colors.count else { return nil }
            return colors
        }

        /// Distinct centers identify the four generated Photos assets after the
        /// stock preview transform, so the fixture refuses unrelated images.
        private static func color(_ part: [String: String]) -> String? {
            guard let rgb = OwnedPhotoFixturePixels.center(part) else { return nil }
            switch (rgb[0] > 160, rgb[1] > 160, rgb[2] > 160) {
            case (true, false, false) where rgb[1] < 95 && rgb[2] < 95: return "red"
            case (false, true, false) where rgb[0] < 95 && rgb[2] < 95: return "green"
            case (false, false, true) where rgb[0] < 95 && rgb[1] < 95: return "blue"
            case (true, true, false) where rgb[2] < 95: return "yellow"
            default: return nil
            }
        }

        private static func reject() -> Reply {
            state.rejected += 1
            recordReceipt()
            return Reply(status: 400, body: #"{"error":{"code":"unexpected_synthetic_day_photo_request"}}"#, contentType: "application/json")
        }

        private static func eventStream(_ answer: String) -> String {
            let delta = ["type": "response.output_text.delta", "delta": answer]
            let completed: [String: Any] = ["type": "response.completed",
                                            "response": ["status": "completed", "output_text": answer]]
            func json(_ value: [String: Any]) -> String {
                // The values above are exclusively JSON-compatible test constants.
                String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
            }
            return "event: response.output_text.delta\ndata: \(json(delta))\n\nevent: response.completed\ndata: \(json(completed))\n\n"
        }

        /// Host readback comes from the actual transport, not the UI success state.
        /// Keep only synthetic color labels and totals, never image bytes or credentials.
        private static func recordReceipt() {
            guard let session else { return }
            let receipt: [String: Any] = [
                "session": session.uuidString.lowercased(),
                "food": state.food.sorted(), "remaining": state.remaining.map { $0 as Any } ?? NSNull(),
                "retried": state.retried, "rejected": state.rejected, "catalogReads": state.catalogReads,
            ]
            guard let bytes = try? JSONSerialization.data(withJSONObject: receipt, options: .sortedKeys),
                  let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
            do {
                try bytes.write(to: folder.appendingPathComponent("OrotDietDayPhotoFixture.json"), options: .atomic)
            } catch {
                NSLog("OROT_DIET_PHOTO_RECEIPT_FAILED %@", String(describing: error))
            }
        }
    }
#endif
