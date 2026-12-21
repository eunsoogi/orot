import Foundation
import Network

// Shipping HttpEventStream (the Claude and Gemini native stream) against a loopback
// server with synthetic bytes. Limits are scaled down so idle and total timeouts run
// in seconds; the shipped values are checked separately. No account or network.

private enum Behavior {
    /// Accept the connection and send nothing, not even headers.
    case silent
    /// Send SSE headers and one keep-alive comment, then nothing. The comment is
    /// long enough that URLSession delivers the response before the silence.
    case keepAliveThenSilent
    /// Send SSE headers, then one data line per interval, then close.
    case steady(count: Int, interval: TimeInterval)
}

private final class LoopbackServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "http-event-stream-host-server")
    private var connections: [NWConnection] = []
    private(set) var port: UInt16 = 0

    init(_ behavior: Behavior) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { state in
            if case .ready = state {
                ready.signal()
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { return }
            connections.append(connection)
            connection.start(queue: queue)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
                Self.respond(connection, behavior, self.queue)
            }
        }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else {
            fatalError("Loopback listener did not start")
        }
        self.port = port
    }

    private static func respond(_ connection: NWConnection, _ behavior: Behavior, _ queue: DispatchQueue) {
        let headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
        switch behavior {
        case .silent:
            return
        case .keepAliveThenSilent:
            let comment = ": " + String(repeating: "k", count: 1024) + "\n\n"
            connection.send(content: Data((headers + comment).utf8), completion: .idempotent)
        case let .steady(count, interval):
            connection.send(content: Data(headers.utf8), completion: .idempotent)
            for index in 0 ..< count {
                queue.asyncAfter(deadline: .now() + interval * Double(index + 1)) {
                    let frame = Data("data: {\"n\":\(index)}\n\n".utf8)
                    if index == count - 1 {
                        connection.send(content: frame, isComplete: true, completion: .contentProcessed { _ in
                            connection.cancel()
                        })
                    } else {
                        connection.send(content: frame, completion: .idempotent)
                    }
                }
            }
        }
    }

    func stop() {
        queue.sync {
            for connection in connections {
                connection.cancel()
            }
        }
        listener.cancel()
    }
}

/// Packets in arrival order, consecutive `lines` merged.
private final class Received: @unchecked Sendable {
    private let lock = NSLock()
    private var packets: [String] = []

    func append(_ name: String) {
        lock.lock()
        defer { lock.unlock() }
        if !(name == "lines" && packets.last == "lines") {
            packets.append(name)
        }
    }

    var all: [String] {
        lock.lock()
        defer { lock.unlock() }
        return packets
    }
}

private func label(_ packet: HttpEventStreamPacket) -> String {
    switch packet {
    case .open: "open"
    case .lines: "lines"
    case let .httpError(status, _): "httpError:\(status)"
    case .end: "end"
    case .failure: "failure"
    case .stalled: "stalled"
    }
}

/// Runs one request and returns the packet labels with consecutive `lines` merged.
private func run(_ behavior: Behavior, limits: HttpEventStreamLimits) throws -> (packets: [String], seconds: TimeInterval) {
    let server = try LoopbackServer(behavior)
    defer { server.stop() }
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(server.port)/stream")!)
    request.httpMethod = "POST"
    request.httpBody = Data("{}".utf8)
    let received = Received()
    let done = DispatchSemaphore(value: 0)
    let started = Date()
    let session = HttpEventStream.start(request, limits: limits) { packet in
        let name = label(packet)
        received.append(name)
        if ["end", "failure", "stalled"].contains(name) || name.hasPrefix("httpError") {
            done.signal()
        }
    }
    guard done.wait(timeout: .now() + 20) == .success else {
        session.invalidateAndCancel()
        fatalError("No terminal packet for \(behavior)")
    }
    return (received.all, Date().timeIntervalSince(started))
}

private func expect(_ condition: Bool, _ message: String) {
    if !condition {
        fatalError(message)
    }
    print("ok - \(message)")
}

@main
enum HttpEventStreamHostRegression {
    static func main() throws {
        setvbuf(stdout, nil, _IOLBF, 0)
        // The shipped values: ordinary requests keep their limits; a watched answer
        // outlasts every declared watchdog limit (longest first limit: 150 s on device)
        // and the 300 s total that used to end a slow, steady answer.
        expect(HttpEventStreamLimits.ordinary == HttpEventStreamLimits(idle: 60, total: 300, timeoutIsStall: false),
               "ordinary requests keep the 60 s idle and 300 s total limits")
        expect(HttpEventStreamLimits.watchedAnswer.idle > 150 && HttpEventStreamLimits.watchedAnswer.total >= 86400,
               "a watched answer is not cut by the transport before the watchdog")
        expect(HttpEventStreamLimits.watchedAnswer.timeoutIsStall, "a watched transport timeout is a stall")

        let watchedIdle = HttpEventStreamLimits(idle: 0.5, total: 30, timeoutIsStall: true)
        let ordinaryIdle = HttpEventStreamLimits(idle: 0.5, total: 30, timeoutIsStall: false)

        // No byte at all: a watched request reports a stall, so the runtime retries once.
        expect(try run(.silent, limits: watchedIdle).packets == ["stalled"],
               "watched: no response bytes end as stalled")
        expect(try run(.keepAliveThenSilent, limits: watchedIdle).packets == ["open", "lines", "stalled"],
               "watched: a keep-alive then silence ends as stalled")
        // Outside the watchdog the transport failure is unchanged.
        expect(try run(.silent, limits: ordinaryIdle).packets == ["failure"],
               "ordinary: no response bytes stay a failure")
        expect(try run(.keepAliveThenSilent, limits: ordinaryIdle).packets == ["open", "lines", "failure"],
               "ordinary: a keep-alive then silence stays a failure")

        // Slow, steady output past a scaled total limit: the ordinary limit cuts it,
        // the shipped watched limits deliver it to the end.
        let steady = Behavior.steady(count: 8, interval: 0.25)
        let cut = try run(steady, limits: HttpEventStreamLimits(idle: 5, total: 1, timeoutIsStall: false))
        expect(cut.packets.last == "failure" && !cut.packets.contains("end") && cut.seconds < 1.9,
               "ordinary: a steady answer longer than the total limit is cut")
        let kept = try run(steady, limits: .watchedAnswer)
        expect(kept.packets == ["open", "lines", "end"] && kept.seconds >= 1.9,
               "watched: a steady answer longer than that limit reaches its end")
    }
}
