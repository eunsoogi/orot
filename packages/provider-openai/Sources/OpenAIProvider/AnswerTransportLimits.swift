import Foundation

/// URLSession needs a number; its defaults would end a reply after 60 seconds without data.
/// These values are not a rule about waiting. A reply that reaches one failed like a lost
/// connection. `HttpEventStream` in the app uses the same pair.
enum AnswerTransportLimits {
    static let idle: TimeInterval = 86400
    static let total: TimeInterval = 604_800

    static func apply(to configuration: URLSessionConfiguration) {
        configuration.timeoutIntervalForRequest = idle
        configuration.timeoutIntervalForResource = total
    }
}
