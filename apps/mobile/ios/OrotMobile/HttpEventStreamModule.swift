import Foundation
import React

@objc(HttpEventStreamModule)
final class HttpEventStreamModule: RCTEventEmitter, @unchecked Sendable {
    private static let packetEvent = "HttpEventStreamPacket"
    /// Main-queue ownership makes cancellation discard already queued callbacks.
    private var sessions: [String: URLSession] = [:]

    @objc override static func requiresMainQueueSetup() -> Bool {
        false
    }

    override func supportedEvents() -> [String]! {
        [Self.packetEvent]
    }

    @objc(start:url:headers:body:)
    func start(_ id: String, url rawURL: String, headers: [String: String], body: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let url = URL(string: rawURL), url.scheme == "https", url.host != nil,
                  url.user == nil, url.password == nil, url.fragment == nil
            else {
                sendEvent(withName: Self.packetEvent, body: ["id": id, "type": "failure"])
                return
            }

            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.httpBody = Data(body.utf8)
            request.allHTTPHeaderFields = headers
            sessions[id]?.invalidateAndCancel()
            sessions[id] = HttpEventStream.start(request) { [weak self] packet in
                DispatchQueue.main.async { [weak self] in
                    self?.deliver(packet, id: id)
                }
            }
        }
    }

    @objc(cancel:)
    func cancel(_ id: String) {
        DispatchQueue.main.async { [weak self] in
            self?.sessions.removeValue(forKey: id)?.invalidateAndCancel()
        }
    }

    override func invalidate() {
        DispatchQueue.main.async { [self] in
            for session in sessions.values {
                session.invalidateAndCancel()
            }
            sessions.removeAll()
        }
        super.invalidate()
    }

    private func deliver(_ packet: HttpEventStreamPacket, id: String) {
        guard sessions[id] != nil else { return }
        var event: [String: Any] = ["id": id]
        switch packet {
        case .open:
            event["type"] = "open"
        case let .lines(lines):
            event["type"] = "lines"
            event["lines"] = lines
        case let .httpError(status, body):
            event["type"] = "httpError"
            event["status"] = status
            event["body"] = body
            sessions.removeValue(forKey: id)
        case .end:
            event["type"] = "end"
            sessions.removeValue(forKey: id)
        case .failure:
            event["type"] = "failure"
            sessions.removeValue(forKey: id)
        }
        sendEvent(withName: Self.packetEvent, body: event)
    }
}
