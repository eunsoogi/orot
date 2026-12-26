#if OROT_TESTS && targetEnvironment(simulator)
    import Foundation
    import UIKit

    /// No test setting reaches the normal bridge build. Use the real saved
    /// settings witness over UUID-owned Keychain aliases, not a JS true flag.
    enum ComposedCanonicalOpenFixture {
        static var requested: Bool {
            UserDefaults.standard.object(forKey: "OROT_SETTINGS_CONSENT_CANONICAL_OPEN") != nil
        }

        static var allowed: Bool {
            SettingsConsentRealtimeFixture.admitted &&
                UserDefaults.standard.string(forKey: "OROT_SETTINGS_CONSENT_CANONICAL_OPEN") == "synthetic"
        }

        static var session: Session?

        static func read(_ service: String, _ account: String) -> [String: Any]? {
            guard allowed, let namespace = session?.namespace,
                  let alias = SettingsConsentRealtimeFixture.canonicalServiceAlias(service, account)
            else { return nil }
            return RealtimeVoiceCanonicalHealthAdmission.read(namespace + "." + alias, "synthetic-settings-consent")
        }

        @MainActor
        static func witness(base: LiveResponsesSettingsGrant, key: String) -> LiveConversationToolsSettingsWitness? {
            guard allowed, let session else { return nil }
            return LiveConversationToolsSettingsWitness.resolve(
                base: base, key: key,
                protected: { allowed && !session.protectedBlocked && UIApplication.shared.isProtectedDataAvailable },
                read: read,
                policy: { service, _ in
                    // Return the synthetic marker only for the policy version recorded in its scope.
                    session.toolPolicy().flatMap { $0["scope"].map { service.contains(".\($0.suffix(2)).") } == true ? $0 : nil }
                },
            )
        }

        static func fixtureCall(emit: @escaping (String, [String: Any]) -> Void) -> RealtimeVoiceCall? {
            if !requested {
                return SettingsConsentRealtimeFixture.requested ? SettingsConsentRealtimeFixture.makeCall(emit: emit) : nil
            }
            let endpoint = RealtimeVoiceSocketEndpoint(networklessTask: {
                session?.transport ?? ComposedCanonicalFixtureTransport()
            })
            return RealtimeVoiceCall(
                audio: SettingsConsentRealtimeFixture.Audio(), socket: RealtimeVoiceSocket(endpoint: endpoint),
                ownership: AudioSessionOwnership(configure: { _, _, _ in }, setActive: { _ in }),
                permission: { $0(allowed && session != nil) }, foreground: { allowed && session != nil }, emit: emit,
            )
        }

        @MainActor
        static func run(_ module: VoiceRealtimeModule, identifier: String, scenario: String,
                        finish: @escaping ([String: Any]) -> Void)
        {
            // Use the product capability the React Native bridge actually exports.
            guard module.constantsToExport()?["supportsLiveCommonConversationToolsV3"] as? Bool == true,
                  allowed, session == nil, module.active == nil,
                  let namespace = SettingsConsentRealtimeFixture.canonicalNamespace(identifier),
                  let value = RealtimeVoiceCanonicalHealthAdmission.read(
                      namespace + ".canonical-synthetic-health-binding", "synthetic-settings-consent",
                  ),
                  let binding = RealtimeVoiceCanonicalHealthAdmission(value),
                  ["open-allow", "open-decline", "open-mismatch", "open-reject-transfer", "open-retired", "open-locked",
                   "open-headless-granted", "open-headless-missing", "open-headless-stale"].contains(scenario)
            else {
                finish(["passed": false])
                return
            }
            let next = Session(namespace: namespace, scenario: scenario, module: module, finish: finish)
            session = next
            next.start(value, binding: binding)
        }

        final class Session {
            let namespace: String
            let scenario: String
            let module: VoiceRealtimeModule
            let finish: ([String: Any]) -> Void
            let transport = ComposedCanonicalFixtureTransport()
            let id = "canonical-open-" + UUID().uuidString
            let exact = #"{"tool":"local-health-context","items":[{"evidenceId":"synthetic","evidenceRevision":"one","content":"fixture"}],"complete":true,"gaps":[]}"#
            var challenges = 0
            var completed = false
            private(set) var protectedBlocked = false
            private var stalePolicy = false
            private var readStalePolicy = false

            init(namespace: String, scenario: String, module: VoiceRealtimeModule, finish: @escaping ([String: Any]) -> Void) {
                self.namespace = namespace
                self.scenario = scenario
                self.module = module
                self.finish = finish
            }

            func toolPolicy() -> [String: String]? {
                guard scenario != "open-headless-missing",
                      var marker = LiveConversationToolsSettingsWitness.fixturePolicy(namespace)
                else { return nil }
                // Keep the paired Settings receipts intact while replacing just
                // the protected marker observed at the native open boundary.
                if stalePolicy {
                    let replacementEpoch = String(repeating: "0", count: 64)
                    readStalePolicy = marker["credentialEpoch"].map { $0 != replacementEpoch } == true
                    marker["credentialEpoch"] = replacementEpoch
                }
                return marker
            }

            @MainActor
            func start(_ value: [String: Any], binding: RealtimeVoiceCanonicalHealthAdmission) {
                guard let key = ComposedCanonicalOpenFixture.read(
                    "com.orot.mobile.voice-settings.v1", "voice-settings",
                )?["apiKey"] as? String, key == "synthetic-live-" + String(namespace.dropFirst("com.orot.test.".count))
                else { complete(false); return }
                let base: NSDictionary = [
                    "backendModel": binding.backendModel, "generation": binding.legacyGeneration,
                    "grantID": binding.legacyGeneration + "-model",
                ]
                if scenario.hasPrefix("open-headless-") {
                    startHeadless(base, key: key)
                    return
                }
                module.reviewCanonicalLiveCall(id, canonical: value as NSDictionary, baseline: base, resolver: { [weak self] result in
                    guard let self else { return }
                    let approved = result as? Bool
                    if scenario == "open-retired" {
                        complete(approved == nil && transport.openCount == 0 && challenges == 0)
                        return
                    }
                    if scenario == "open-decline" {
                        guard approved == false else { complete(false); return }
                        open(id, key: key, options: ["language": "auto", "voice": "default"])
                        return
                    }
                    guard approved == true, let grant = LiveResponsesSettingsGrant(base),
                          let current = ComposedCanonicalOpenFixture.witness(base: grant, key: key)
                    else { complete(false); return }
                    var registration = LiveCanonicalContextV3Transport.registration(current)
                    if scenario == "open-mismatch" {
                        registration["credentialEpoch"] = "foreign"
                    }
                    protectedBlocked = scenario == "open-locked"
                    open(id, key: key, options: [
                        "language": "auto", "voice": "default", "commonToolsRegistration": registration,
                    ])
                }, rejecter: { [weak self] _, _, _ in self?.complete(false) })
                DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
                    self?.complete(false)
                }
            }

            @MainActor
            private func startHeadless(_ base: NSDictionary, key: String) {
                guard let grant = LiveResponsesSettingsGrant(base) else { complete(false); return }
                let current = ComposedCanonicalOpenFixture.witness(base: grant, key: key)
                var options: [String: Any] = ["language": "auto", "voice": "default"]
                if scenario == "open-headless-missing" {
                    guard current == nil else { complete(false); return }
                } else {
                    guard let current else { complete(false); return }
                    options["commonToolsRegistration"] = LiveCanonicalContextV3Transport.registration(current)
                    stalePolicy = scenario == "open-headless-stale"
                }
                // Pass the audio-only or exact captured registration directly
                // to the same bridge entry used by ordinary Live startup.
                open(id, key: key, options: options as NSDictionary)
                DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
                    self?.complete(false)
                }
            }

            private func open(_ requested: String, key: String, options: NSDictionary) {
                module.openLiveCall(requested, model: "gpt-live-1.1", apiKey: key, options: options, resolver: { [weak self] _ in
                    guard let self else { return }
                    guard transport.openCount == 1,
                          let begin = transport.submitted.first?["session"] as? [String: Any],
                          let delegation = begin["delegation"] as? [String: Any]
                    else { complete(false); return }
                    if ["open-decline", "open-headless-missing"].contains(scenario) {
                        complete(delegation["type"] as? String == "client" && challenges == 0 && transport.resultFrames.isEmpty)
                        return
                    }
                    guard scenario != "open-mismatch", let response = delegation["responses"] as? [String: Any],
                          let tools = response["tools"] as? [[String: Any]],
                          tools.compactMap({ $0["name"] as? String }) == [RealtimeVoiceCanonicalHealthAdmission.name]
                    else { complete(false); return }
                    transport.delegate()
                }, rejecter: { [weak self] code, _, _ in
                    guard let self else { return }
                    // Another startup failure cannot prove stale Settings consent was rejected.
                    let rejected = ["open-mismatch", "open-locked"].contains(scenario) ||
                        (scenario == "open-headless-stale" && readStalePolicy && code == "VOICE_LIVE_FAILED")
                    complete(rejected && transport.openCount == 0 && challenges == 0 && transport.resultFrames.isEmpty)
                })
            }

            func receive(_ event: String, _ payload: [String: Any]) {
                guard event == "VoiceRealtimeCommonToolBatch",
                      let calls = payload["calls"] as? [[String: Any]], calls.count == 1,
                      let tool = calls.first, tool["callId"] as? String == id,
                      tool["name"] as? String == RealtimeVoiceCanonicalHealthAdmission.name,
                      let challenge = tool["challengeId"] as? String
                else { return }
                challenges += 1
                let denying = scenario == "open-reject-transfer"
                if !denying {
                    var entry = LiveCanonicalContextV3Transport.stock
                    entry["canonicalId"] = RealtimeVoiceCanonicalHealthAdmission.name
                    guard let session = tool["sessionId"] as? String, let delegation = tool["delegationId"] as? String,
                          let response = tool["responseId"] as? String, let function = tool["toolCallId"] as? String,
                          let bytes = try? JSONSerialization.data(withJSONObject: [entry]),
                          module.attestLiveCommonConversationTurn(id, sessionId: session, delegationId: delegation,
                                                                  responseId: response, challengeId: challenge, toolCallId: function,
                                                                  catalog: String(decoding: bytes, as: UTF8.self)).boolValue,
                          module.claimLiveCommonConversationResult(id, challengeId: challenge, exactOutput: exact).boolValue
                    else { complete(false); return }
                }
                module.settleLiveCommonConversationResult(id, challengeId: challenge, output: denying ? nil : exact, resolver: { [weak self] accepted in
                    guard let self else { return }
                    let frames = transport.resultFrames
                    if denying {
                        complete(challenges == 1 && frames.isEmpty)
                    } else {
                        let item = frames.first?["item"] as? [String: Any]
                        let matchesOutput = item?["output"] as? String == exact
                        let continues = frames.last?["type"] as? String == "response.create"
                        complete((accepted as? Bool) == true && challenges == 1 && frames.count == 2 && matchesOutput && continues)
                    }
                }, rejecter: { [weak self] _, _, _ in self?.complete(false) })
            }

            private func complete(_ passed: Bool) {
                guard !completed else { return }
                completed = true
                module.retireCanonicalLiveReview(id, resolver: { _ in }, rejecter: { _, _, _ in })
                module.stopRealtimeCall(id, resolver: { [self] _ in
                    ComposedCanonicalOpenFixture.session = nil
                    finish(["passed": passed])
                }, rejecter: { [self] _, _, _ in
                    ComposedCanonicalOpenFixture.session = nil
                    finish(["passed": false])
                })
            }
        }
    }
#endif
