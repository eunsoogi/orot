import AVFoundation
import Foundation

/// The dictation ports pull in Speech; the voice call never uses them.
protocol VoiceDuplexAudioPort {
    func start(input: @escaping (AVAudioPCMBuffer) -> Void) throws
    func stop()
}

/// The physical socket boundary. Nothing leaves the process; every write is kept and
/// acknowledged at once unless a test holds the acknowledgements.
final class HostVoiceWire: RealtimeVoiceSocketTask {
    private(set) var frames: [[String: Any]] = []
    private(set) var closed = false
    private var held: [@Sendable (Error?) -> Void] = []
    private var input: (@Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void)?
    var holdsWrites = false

    func resume() {}

    func send(_ message: URLSessionWebSocketTask.Message, completionHandler: @escaping @Sendable (Error?) -> Void) {
        frames.append(RealtimeVoiceSocket.decodeSocketEvent(message) ?? [:])
        if holdsWrites {
            held.append(completionHandler)
        } else {
            completionHandler(nil)
        }
    }

    func receive(completionHandler: @escaping @Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void) {
        input = completionHandler
    }

    func cancel(with _: URLSessionWebSocketTask.CloseCode, reason _: Data?) {
        closed = true
        input = nil
    }

    func releaseWrites(_ error: Error? = nil) {
        holdsWrites = false
        defer { held.removeAll() }
        held.forEach { $0(error) }
    }

    /// Confirm the oldest open writes one at a time and keep the later ones open.
    func confirmWrites(_ count: Int) {
        for _ in 0 ..< count where !held.isEmpty {
            held.removeFirst()(nil)
            Self.drain()
        }
    }

    func deliver(_ event: [String: Any]) {
        guard let receive = input, let bytes = try? JSONSerialization.data(withJSONObject: event) else { return }
        input = nil
        receive(.success(.data(bytes)))
        Self.drain()
    }

    /// Run the main queue until the call has handled every hop that one event starts.
    static func drain() {
        for _ in 0 ..< 12 {
            var reached = false
            DispatchQueue.main.async { reached = true }
            while !reached {
                RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
            }
        }
    }
}

/// One shipping voice call over the synthetic wire, with the shipping common transport,
/// source pins, tool bridge and socket queue. Records what the app would be asked to run.
@MainActor
final class HostVoiceCall {
    typealias Owner = LiveResponsesAdmission.Owner
    static let read = "local-personal-records"
    static let save = "save-past-health-history"

    let wire = HostVoiceWire(), app = HostVoiceApp()
    let audio = HostVoiceAudio()
    private let pins = LiveCommonV3SourcePins()
    private(set) var call: RealtimeVoiceCall!
    private(set) var transport: LiveCanonicalContextV3Transport!
    private(set) var requested: [[String: String]] = []
    private(set) var emitted: [String] = []; private(set) var bodies: [(name: String, body: [String: Any])] = []
    private(set) var endings: [String] = []
    private var sequence = 0; private var offset = 0
    private let catalog: LiveCommonToolCatalog
    init(model: String = "gpt-6-luna", policy: String = "common-tools-v4", searches: Set<String> = [], permission: @escaping (@escaping (Bool) -> Void) -> Void = { $0(true) },
         echo: (inout [String: Any]) -> Void = { _ in })
    {
        let selected = LiveConversationToolsSettingsWitness(
            backendModel: model, credentialEpoch: "synthetic", generation: "generation",
            grantID: "generation-model", voiceGeneration: "voice", policy: policy,
        )
        catalog = LiveCommonToolCatalog.named(policy, requested: ["tools": searches.map { ["name": $0] }])!
        let socket = RealtimeVoiceSocket(endpoint: RealtimeVoiceSocketEndpoint(networklessTask: { [wire] in wire }))
        call = RealtimeVoiceCall(
            audio: audio, socket: socket,
            ownership: audio.ownership, systemCall: app,
            permission: permission, foreground: { [app] in app.state == .active }, background: { [app] in app.state == .background },
            emit: { [weak self] name, body in MainActor.assumeIsolated { self?.bodies.append((name, body)); self?.emitted.append(name + (body["routeChanged"] == nil ? "" : " route")) } },
        )
        call.reportTermination = { [weak self] stage in MainActor.assumeIsolated { self?.endings.append(stage.rawValue) } }
        transport = LiveCanonicalContextV3Transport(
            call: "call", requested: LiveCanonicalContextV3Transport.registration(selected, catalog: catalog), witness: { [app] in app.consented ? selected : nil },
            startupCurrent: { $0 == "call" }, owns: { [weak self] in self?.call.ownsManagedV3($0) == true },
            ownsRequest: { [weak self] in self?.call.managedResponses?.ownsCompleted($0) == true },
            sourceTicketCurrent: pins.matches,
        )
        let admission = transport.bridge(pins: pins) { [weak self] name, body in
            guard name == "VoiceRealtimeCommonToolBatch", let calls = body["calls"] as? [[String: String]] else { return }
            self?.requested += calls
        }
        var opened = false
        call.open("call", model: "gpt-live-1.1", key: "synthetic", language: "en", managedAdmission: admission) {
            opened = (try? $0.get()) != nil
        }
        HostVoiceWire.drain()
        var session: [String: Any] = ["id": "session", "model": "gpt-live-1.1", "status": "active",
                                      "expires_at": Date().timeIntervalSince1970 + 600]
        echo(&session)
        wire.deliver(["type": "session.started", "event_id": "started", "session": session])
        precondition(opened, "the call opens")
        precondition(transport.acknowledge(owner) != nil, "the call owns its tools")
        call.acknowledgeManagedBackgroundOwner(owner)
    }

    private var owner: Owner {
        Owner(callID: "call", sessionID: call.liveSessionID ?? "", epoch: call.liveSocketEpoch ?? UUID())
    }

    /// Both the call and its socket are alive, and microphone audio still goes out.
    var isConnected: Bool {
        let sent = wire.frames.count
        audio.capture(0)
        HostVoiceWire.drain()
        return call.id == "call" && !wire.closed && wire.frames.dropFirst(sent).map { $0["type"] as? String } == ["session.input_audio.append"]
    }

    var sessionTools: [String: Any] {
        let session = wire.frames.first { $0["type"] as? String == "session.start" }?["session"] as? [String: Any]
        return (session?["delegation"] as? [String: Any])?["responses"] as? [String: Any] ?? [:]
    }

    /// The microphone frames that reached the wire, by the mark of each.
    var sentAudio: [UInt8] {
        wire.frames.filter { $0["type"] as? String == "session.input_audio.append" }
            .compactMap { ($0["audio"] as? String).flatMap { Data(base64Encoded: $0) }?.first }
    }

    /// The service speaks one frame.
    func answerAloud(_ mark: UInt8) {
        wire.deliver(["type": "session.output_audio.delta", "event_id": event(), "delta": Data([mark, mark]).base64EncodedString()])
    }

    /// The tool frames after setup, as "call id: output" and then the continuation.
    var toolFrames: [String] {
        wire.frames.compactMap { frame in
            switch frame["type"] as? String {
            case "response.item.create":
                let item = frame["item"] as? [String: String]
                return (item?["call_id"] ?? "") + ": " + (item?["output"] ?? "")
            case "response.create": return "continue"
            default: return nil
            }
        }
    }

    func speak() {
        offset += 10
        wire.deliver(["type": "session.input_transcript.delta", "event_id": event(), "delta": "synthetic",
                      "start_ms": offset, "end_ms": offset + 1])
    }

    /// A new spoken question starts one delegation and its first response.
    func ask(_ delegation: String, response: String) {
        offset += 10
        wire.deliver(["type": "session.delegation.created", "event_id": event(), "offset_ms": offset,
                      "delegation": ["type": "delegation", "id": delegation, "target": "responses", "response_id": response]])
        nested(delegation, ["type": "response.created", "response": ["id": response]])
    }

    /// The service continues a delegation after the last `response.create`.
    func resume(_ delegation: String, response: String) {
        nested(delegation, ["type": "response.created", "response": ["id": response]], echo: true)
    }

    func toolCall(_ delegation: String, _ id: String, _ name: String = HostVoiceCall.read, arguments: String? = nil, echo: Bool = false) {
        let arguments = arguments ?? (name == Self.save ? #"{"userMessage":"Synthetic statement."}"# : #"{"query":"synthetic"}"#)
        nested(delegation, ["type": "response.output_item.done",
                            "item": ["type": "function_call", "call_id": id, "name": name, "arguments": arguments]], echo: echo)
    }

    func complete(_ delegation: String, response: String, echo: Bool = false) {
        nested(delegation, ["type": "response.completed", "response": ["id": response, "status": "completed", "output": [] as [String]]],
               echo: echo)
    }

    /// Settle the pending app request the way JavaScript does: attest, claim, then send.
    func settle(_ output: String) -> Bool {
        guard let item = requested.last, let challenge = item["challengeId"] else { return false }
        let preparedCatalog = catalog.descriptors.map { $0.merging(["canonicalId": $0["name"] ?? ""]) { $1 } }
        let bytes = try! JSONSerialization.data(withJSONObject: preparedCatalog)
        guard pins.attest(call: "call", session: "session", delegation: item["delegationId"] ?? "", response: item["responseId"] ?? "",
                          challenge: challenge, function: item["toolCallId"] ?? "", catalog: String(decoding: bytes, as: UTF8.self)),
            pins.claim("call", challenge, output)
        else { return false }
        var accepted = false
        transport.settleBridge(callId: "call", challenge: challenge, exact: output) { accepted = $0 }
        HostVoiceWire.drain()
        return accepted
    }

    func mute() {
        try? call.pause("call")
        HostVoiceWire.drain()
    }

    /// Lift the mute and let the service acknowledge exactly that command.
    func unmute() {
        call.resume("call") { _ in }
        HostVoiceWire.drain()
        confirmRelease()
    }

    func confirmRelease() {
        let command = wire.frames.last { $0["type"] as? String == "session.input_audio.unmute" }?["event_id"] as? String
        wire.deliver(["type": "session.input_audio.unmuted", "event_id": event(), "client_event_id": command ?? ""])
    }

    func stop() {
        try? call.stop("call")
        HostVoiceWire.drain()
    }

    private func nested(_ delegation: String, _ value: [String: Any], echo: Bool = false) {
        var frame: [String: Any] = ["type": "response.event", "event_id": event(), "delegation_id": delegation, "event": value]
        if echo {
            frame["client_event_id"] = wire.frames.last { $0["type"] as? String == "response.create" }?["event_id"]
        }
        wire.deliver(frame)
    }

    private func event() -> String {
        sequence += 1
        return "event-\(sequence)"
    }
}
