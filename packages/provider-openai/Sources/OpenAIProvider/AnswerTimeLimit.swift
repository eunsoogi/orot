import Foundation

/// No timer ends an answer or a report. URLSession has no value for "off", so its idle
/// and total limits get the largest interval. Leaving them out would mean 60 seconds
/// without data and 7 days in total.
enum AnswerTimeLimit {
    static let none = TimeInterval.greatestFiniteMagnitude

    static func remove(from configuration: URLSessionConfiguration) {
        configuration.timeoutIntervalForRequest = none
        configuration.timeoutIntervalForResource = none
    }
}
