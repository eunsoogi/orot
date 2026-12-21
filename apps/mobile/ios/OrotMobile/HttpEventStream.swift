import Foundation

enum HttpEventStreamPacket: Sendable {
    case open
    case lines([String])
    case httpError(Int, String)
    case end
    case failure
    /// A watched answer went idle at the transport. The runtime treats it as a stall.
    case stalled
}

/// URLSession limits for one stream. An ordinary request keeps the 60 s idle and
/// 300 s total limits. While the shared lookup-answer watchdog guards a reply, that
/// watchdog decides when silence or a slow answer ends, so the transport limits sit
/// far above it and a transport timeout is reported as a stall, not as unavailable.
struct HttpEventStreamLimits: Sendable, Equatable {
    let idle: TimeInterval
    let total: TimeInterval
    let timeoutIsStall: Bool

    static let ordinary = HttpEventStreamLimits(idle: 60, total: 300, timeoutIsStall: false)
    static let watchedAnswer = HttpEventStreamLimits(idle: 86400, total: 604_800, timeoutIsStall: true)
}

/// A URLSession delegate serializes data callbacks per request. It owns framing at
/// the byte boundary so a UTF-8 scalar split across packets is decoded exactly once.
final class HttpEventStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private static let maximumResponseBytes = 8 * 1024 * 1024
    private static let maximumErrorBytes = 64 * 1024
    private let emit: @Sendable (HttpEventStreamPacket) -> Void
    private let timeoutIsStall: Bool
    private var pending = Data()
    private var status: Int?
    private var receivedBytes = 0
    private var skipLF = false
    private var firstLine = true
    private var finished = false

    private init(timeoutIsStall: Bool, emit: @escaping @Sendable (HttpEventStreamPacket) -> Void) {
        self.timeoutIsStall = timeoutIsStall
        self.emit = emit
    }

    static func start(_ request: URLRequest, limits: HttpEventStreamLimits = .ordinary,
                      emit: @escaping @Sendable (HttpEventStreamPacket) -> Void) -> URLSession
    {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = limits.idle
        configuration.timeoutIntervalForResource = limits.total
        let delegate = HttpEventStream(timeoutIsStall: limits.timeoutIsStall, emit: emit)
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        session.dataTask(with: request).resume()
        return session
    }

    /// Refuse redirection before URLSession can forward the request body or key.
    func urlSession(_: URLSession, task _: URLSessionTask,
                    willPerformHTTPRedirection _: HTTPURLResponse, newRequest _: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void)
    {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask _: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void)
    {
        guard let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            finish(.failure, session)
            return
        }
        let code = http.statusCode
        let isSuccess = (200 ... 299).contains(code)
        guard !(300 ... 399).contains(code), !isSuccess || http.mimeType == "text/event-stream" else {
            completionHandler(.cancel)
            finish(.failure, session)
            return
        }
        status = code
        if isSuccess {
            emit(.open)
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask _: URLSessionDataTask, didReceive data: Data) {
        guard !finished, let status else { return }
        receivedBytes += data.count
        if !(200 ... 299).contains(status) {
            if receivedBytes > Self.maximumErrorBytes {
                finish(.httpError(status, ""), session)
            } else {
                pending.append(data)
            }
            return
        }
        guard receivedBytes <= Self.maximumResponseBytes, let lines = readLines(data) else {
            finish(.failure, session)
            return
        }
        if !lines.isEmpty {
            emit(.lines(lines))
        }
    }

    func urlSession(_ session: URLSession, task _: URLSessionTask, didCompleteWithError error: Error?) {
        if timeoutIsStall, (error as? URLError)?.code == .timedOut {
            finish(.stalled, session)
            return
        }
        guard error == nil, let status else {
            finish(.failure, session)
            return
        }
        if (200 ... 299).contains(status) {
            // Incomplete final lines cannot dispatch an SSE frame.
            finish(.end, session)
        } else {
            finish(.httpError(status, String(data: pending, encoding: .utf8) ?? ""), session)
        }
    }

    /// SSE permits CRLF, bare CR and bare LF, including CRLF split across callbacks.
    private func readLines(_ data: Data) -> [String]? {
        var lines: [String] = []
        var start = data.startIndex
        for index in data.indices {
            let byte = data[index]
            if skipLF {
                skipLF = false
                if byte == 10 {
                    start = data.index(after: index)
                    continue
                }
            }
            guard byte == 10 || byte == 13 else { continue }
            pending.append(contentsOf: data[start ..< index])
            guard var line = String(data: pending, encoding: .utf8) else { return nil }
            if firstLine, line.unicodeScalars.first?.value == 0xFEFF {
                line.removeFirst()
            }
            firstLine = false
            lines.append(line)
            pending.removeAll(keepingCapacity: true)
            skipLF = byte == 13
            start = data.index(after: index)
        }
        pending.append(contentsOf: data[start...])
        return lines
    }

    private func finish(_ packet: HttpEventStreamPacket, _ session: URLSession) {
        guard !finished else { return }
        finished = true
        session.invalidateAndCancel()
        emit(packet)
    }
}
