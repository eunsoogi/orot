import Foundation

#if canImport(FoundationModels) && !(OROT_TESTS && targetEnvironment(simulator))
    import FoundationModels

    /// One Conversation's SDK session, reused so each turn reads only what is new.
    ///
    /// The SDK reuses its model state only up to a point where an earlier request of the
    /// same session ended. The first request therefore reads the fixed part (instructions,
    /// tools and response format) and stops: that is the `base`. Later requests return the
    /// transcript to the base, or to the base plus saved history, before they add input.
    /// JavaScript decides when a session may continue; a new session id always rebuilds.
    @available(iOS 27.0, macOS 27.0, *)
    final class AppleKeptConversation: @unchecked Sendable {
        static let slot: AppleKeptSessionSlot<AppleKeptConversation> = {
            let slot = AppleKeptSessionSlot<AppleKeptConversation> { !$0.session.isResponding }
            slot.releaseUnderMemoryPressure()
            return slot
        }()

        let session: LanguageModelSession
        let callback: AppleNativeToolCallback
        /// Describes the response once. Answers then omit the schema from the prompt;
        /// guided generation still enforces the exact schema of each request.
        private let format: String
        /// Finished exchanges in that format. Without them the model often pads the JSON
        /// with blank output until the window is full.
        private let examples: [Transcript.Entry]
        private var base: [Transcript.Entry] = []
        private let lock = NSLock()
        private var modelStateLost = true

        init(session: LanguageModelSession, callback: AppleNativeToolCallback, format: String, examples: [[String]]) {
            self.session = session
            self.callback = callback
            self.format = format
            self.examples = examples.filter { $0.count == 2 }.flatMap { exchange -> [Transcript.Entry] in [
                .prompt(Transcript.Prompt(segments: [.text(.init(content: exchange[0]))])),
                .response(Transcript.Response(assetIDs: [], segments: [.text(.init(content: exchange[1]))])),
            ] }
            // A lookup is a guided reply here, so the declared tools are never called.
            callback.permitCalls(false)
        }

        /// The system keeps model state for one session. After another session or a token
        /// count, one more read of the base makes the following requests fast again.
        func markModelStateLost() {
            lock.lock(); defer { lock.unlock() }
            modelStateLost = true
        }

        /// Leave exactly the fixed part and these saved exchanges in the session.
        private func hold(_ history: [String]) {
            var transcript = session.transcript
            transcript.history.replaceSubrange(
                transcript.history.startIndex ..< transcript.history.endIndex,
                with: base + history.map { .prompt(Transcript.Prompt(segments: [.text(.init(content: $0))])) },
            )
            session.transcript = transcript
        }

        /// Hold this history, add one input and generate.
        private func generate<Value>(_ history: [String], _ body: () async throws -> Value) async throws -> Value {
            if takeLostState() {
                base = examples
                hold([])
                do {
                    _ = try await session.respond(to: format + "\nReply with OK only.",
                                                  options: GenerationOptions(maximumResponseTokens: 1))
                } catch {
                    // Stopped while reading the base: the next request reads it again.
                    markModelStateLost()
                    throw error
                }
                base = Array(session.transcript.history)
            }
            hold(history)
            let cached = session.usage.input.cachedTokenCount
            let value = try await body()
            // Only a finished answer reports how much it reused, never a stopped one.
            if session.usage.input.cachedTokenCount == cached {
                markModelStateLost()
            }
            return value
        }

        /// The SDK can keep generating blank JSON after a good start. End such an answer
        /// early and ask once more, for `retry`: the same reply without its optional layout.
        private func answer(
            _ history: [String], _ turn: String, schema: GenerationSchema, retry: GenerationSchema, options: GenerationOptions,
            snapshot: ((String) -> Bool)?,
        ) async throws -> String {
            let silence = AppleStreamSilence()
            func attempt(_ schema: GenerationSchema, watched: Bool) async throws -> String {
                try await generate(history) {
                    try await silence.run(watched: watched) {
                        try await AppleNativeToolSession.generate(
                            self.session, turn, schema: schema, inPrompt: false, options: options,
                            snapshot: snapshot.map { snapshot in { silence.received($0); return snapshot($0) } },
                        )
                    }
                }
            }
            do {
                return try await attempt(schema, watched: snapshot != nil)
            } catch is AppleStreamSilence.Expired {
                try await waitUntilIdle()
                return try await attempt(retry, watched: false)
            }
        }

        /// The SDK can report a stopped answer before its session accepts the next request.
        private func waitUntilIdle(_ limit: Duration = .seconds(3)) async throws {
            let end = ContinuousClock.now + limit
            while session.isResponding {
                guard ContinuousClock.now < end else { throw Self.unavailable() }
                try await Task.sleep(for: .milliseconds(20))
            }
        }

        /// Continue this conversation's session, or build it when the id is new.
        static func respond(
            _ request: [String: Any], _ kept: [String: Any], schema: GenerationSchema, generation: AppleNativeToolGeneration,
            snapshot: ((String) -> Bool)?, make: () -> (LanguageModelSession, AppleNativeToolCallback),
        ) async throws -> [String: Any] {
            guard let id = kept["session"] as? String, let format = kept["base"] as? String,
                  let examples = kept["examples"] as? [[String]], let history = kept["history"] as? [String],
                  let turn = request["prompt"] as? String, let retry = kept["retrySchema"] as? [String: Any]
            else { throw AppleNativeToolGeneration.failure("Kept session request was invalid.") }
            let retrySchema = try GenerationSchema(root: AppleFoundationModelsCodec.schema(retry), dependencies: [])
            let use = try await slot.use(id)
            var keep = false
            defer { slot.finish(use, keep: keep) }
            let held = use.kept ?? {
                let (session, callback) = make()
                return AppleKeptConversation(session: session, callback: callback, format: format, examples: examples)
            }()
            if use.kept == nil {
                slot.install(held, for: use)
            } else {
                AppleNativeToolTrace.record("sdk_session_continued", generation: generation)
            }
            held.callback.bind(generation)
            var options = AppleFoundationModelsCodec.nativeToolOptions(request)
            options.toolCallingMode = nil
            do {
                let text = try await held.answer(
                    history, turn, schema: schema, retry: retrySchema, options: options, snapshot: snapshot,
                )
                // Saved history replaces this turn's evidence and raw reply on the next turn.
                held.hold(history)
                keep = true
                return try AppleFoundationModelsCodec.normalize(text, ["mode": "structured"], requestId: generation.requestId)
            } catch let stopped as CancellationError {
                // The app may ask this session for the lookup that the stopped answer needs.
                // The next request replaces the transcript, and a new turn has a new id.
                keep = true
                throw stopped
            }
        }

        /// A small request of the same turn that must not see the conversation. It runs in
        /// this session because another session would evict the state the answer reuses.
        static func aside(_ request: [String: Any], session id: String, requestId: String) async throws -> [String: Any] {
            guard let use = try await slot.useExisting(id), let held = use.kept else { throw unavailable() }
            // The next request replaces the transcript, so even a stopped aside leaves nothing.
            defer { slot.finish(use, keep: true) }
            guard let prompt = request["prompt"] as? String, let raw = request["schema"] as? [String: Any]
            else { throw unavailable() }
            let schema = try GenerationSchema(root: AppleFoundationModelsCodec.schema(raw), dependencies: [])
            let options = GenerationOptions(temperature: request["temperature"] as? Double,
                                            maximumResponseTokens: request["maxOutputTokens"] as? Int)
            let text = try await held.generate([]) {
                try await held.session.respond(to: prompt, schema: schema, includeSchemaInPrompt: false, options: options)
                    .content.jsonString
            }
            return try AppleFoundationModelsCodec.normalize(text, ["mode": "structured"], requestId: requestId)
        }

        /// The caller may send the same request to a separate session: none was started here.
        private static func unavailable() -> NSError {
            appleFoundationModelsFailure("KEPT_SESSION_UNAVAILABLE", "No kept session can take this request.", nil)
        }

        private func takeLostState() -> Bool {
            lock.lock(); defer { lock.unlock() }
            defer { modelStateLost = false }
            return modelStateLost
        }
    }

    /// Any other use of the system model evicts the kept session's model state.
    func appleModelUsedOutsideKeptConversation(_ request: [String: Any] = [:]) {
        if #available(iOS 27.0, macOS 27.0, *), request["kept"] == nil {
            AppleKeptConversation.slot.current?.markModelStateLost()
        }
    }
#endif
