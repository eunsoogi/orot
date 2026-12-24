import Foundation
import Network

// Shipping HttpEventStream (the Claude and Gemini native stream) against a loopback
// server with synthetic bytes. The ordinary run stays short and checks the shipped
// limits as values. `--full` also waits longer than the former limits (60 s without
// data, 300 s in total). No account or network.

private enum Behavior {
    /// Send nothing for `silence` seconds, not even headers, then one data line and the end.
    case silentStart(silence: TimeInterval)
    /// Send SSE headers and one data line, stay silent, then send another and the end.
    case silentMiddle(silence: TimeInterval)
    /// Send SSE headers, then one data line per interval, then close.
    case steady(count: Int, interval: TimeInterval)
    /// Send SSE headers and one data line, then drop the connection.
    case lost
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
                Self.drain(connection)
            }
        }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else {
            fatalError("Loopback listener did not start")
        }
        self.port = port
    }

    /// Reads the rest of a request that carries photos.
    private static func drain(_ connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { _, _, done, error in
            if !done, error == nil {
                drain(connection)
            }
        }
    }

    private static func respond(_ connection: NWConnection, _ behavior: Behavior, _ queue: DispatchQueue) {
        let headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
        // Long enough that URLSession delivers the response before a silence.
        let first = Data((headers + "data: " + String(repeating: "k", count: 1024) + "\n\n").utf8)
        func send(_ data: Data, after delay: TimeInterval, last: Bool = false) {
            queue.asyncAfter(deadline: .now() + delay) {
                guard last else { return connection.send(content: data, completion: .idempotent) }
                connection.send(content: data, isComplete: true, completion: .contentProcessed { _ in
                    connection.cancel()
                })
            }
        }
        switch behavior {
        case let .silentStart(silence):
            send(first, after: silence, last: true)
        case let .silentMiddle(silence):
            send(first, after: 0)
            send(Data("data: {}\n\n".utf8), after: silence, last: true)
        case let .steady(count, interval):
            send(first, after: 0)
            for index in 1 ... count {
                send(Data("data: {\"n\":\(index)}\n\n".utf8), after: interval * Double(index), last: index == count)
            }
        case .lost:
            // The promised length never arrives, so the close is an error and not an end.
            let short = headers.replacingOccurrences(of: "Connection: close", with: "Content-Length: 65536")
            send(Data((short + "data: " + String(repeating: "k", count: 1024) + "\n\n").utf8), after: 0)
            queue.asyncAfter(deadline: .now() + 0.3) { connection.cancel() }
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
    }
}

/// Runs one request and returns the packet labels with consecutive `lines` merged.
private func run(_ behavior: Behavior, body: Data = Data("{}".utf8), atMost: TimeInterval = 20) throws -> (packets: [String], seconds: TimeInterval) {
    let server = try LoopbackServer(behavior)
    defer { server.stop() }
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(server.port)/stream")!)
    request.httpMethod = "POST"
    request.httpBody = body
    let received = Received()
    let done = DispatchSemaphore(value: 0)
    let started = Date()
    let session = HttpEventStream.start(request) { packet in
        let name = label(packet)
        received.append(name)
        if ["end", "failure"].contains(name) || name.hasPrefix("httpError") {
            done.signal()
        }
    }
    guard done.wait(timeout: .now() + atMost) == .success else {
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
        let session = HttpEventStream.start(URLRequest(url: URL(string: "http://127.0.0.1:9/")!)) { _ in }
        expect(session.configuration.timeoutIntervalForRequest == 86400, "24 hours without data")
        expect(session.configuration.timeoutIntervalForResource == 604_800, "7 days in total")
        session.invalidateAndCancel()

        expect(try run(.silentStart(silence: 1)).packets == ["open", "lines", "end"],
               "a reply that is silent before its first byte completes")
        expect(try run(.silentMiddle(silence: 1)).packets == ["open", "lines", "end"],
               "a reply that is silent in the middle completes")
        expect(try run(.lost).packets.last == "failure", "a lost connection still ends the reply")

        guard CommandLine.arguments.contains("--full") else { return }
        let photos = Data(repeating: UInt8(ascii: "p"), count: 4 * 1024 * 1024)
        let cases: [(String, Behavior, TimeInterval)] = [
            ("no byte for 65 s", .silentStart(silence: 65), 65),
            ("65 s without data in the middle", .silentMiddle(silence: 65), 65),
            ("310 s in total", .steady(count: 62, interval: 5), 310),
        ]
        let runs: [((String, Behavior, TimeInterval), Data?)] = cases.flatMap { [($0, nil), ($0, photos)] }
        DispatchQueue.concurrentPerform(iterations: runs.count) { index in
            let ((name, behavior, seconds), photos) = runs[index]
            let result = try? run(behavior, body: photos ?? Data("{}".utf8), atMost: seconds + 20)
            expect(result?.packets == ["open", "lines", "end"] && result!.seconds >= seconds,
                   "completes after \(name)\(photos == nil ? "" : ", with photos")")
        }
    }
}
