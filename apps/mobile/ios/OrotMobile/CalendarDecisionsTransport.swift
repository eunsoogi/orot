import Foundation
import React

/// JS owns request-scoped consent and account revision checks; this bridge limits the wire destination.
/// Neither server bodies nor Foundation errors are included in rejection messages or logs.
@objc(CalendarDecisionsTransport)
final class CalendarDecisionsTransport: NSObject {
    private let lock = NSLock()
    private var requests: [String: CalendarDecisionsRequest] = [:]
    private typealias Purpose = CalendarDecisionsRequest.Purpose
    private var cancelled: [Purpose: Set<String>] = [:]
    private var closedPurposes: Set<Purpose> = []
    private var invalidated = false

    @objc static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(post:apiKey:requestId:resolver:rejecter:)
    func post(_ body: String, apiKey: String, requestId: String,
              resolver resolve: @escaping RCTPromiseResolveBlock,
              rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        start(body, apiKey: apiKey, requestId: requestId, purpose: .calendar, resolver: resolve, rejecter: reject)
    }

    @objc(postMealPhotos:apiKey:requestId:resolver:rejecter:)
    func postMealPhotos(_ body: String, apiKey: String, requestId: String,
                        resolver resolve: @escaping RCTPromiseResolveBlock,
                        rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        start(body, apiKey: apiKey, requestId: requestId, purpose: .mealPhotos, resolver: resolve, rejecter: reject)
    }

    @objc(postGeminiCalendar:apiKey:requestId:resolver:rejecter:)
    func postGeminiCalendar(_ body: String, apiKey: String, requestId: String,
                            resolver resolve: @escaping RCTPromiseResolveBlock,
                            rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        start(body, apiKey: apiKey, requestId: requestId, purpose: .geminiCalendar, resolver: resolve, rejecter: reject)
    }

    @objc(postGeminiMealPhotos:apiKey:requestId:resolver:rejecter:)
    func postGeminiMealPhotos(_ body: String, apiKey: String, requestId: String,
                              resolver resolve: @escaping RCTPromiseResolveBlock,
                              rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        start(body, apiKey: apiKey, requestId: requestId, purpose: .geminiMealPhotos, resolver: resolve, rejecter: reject)
    }

    private static let prefixes: [(String, Purpose)] = [
        ("calendar-decisions", .calendar), ("meal-photo-decisions", .mealPhotos),
        ("gemini-calendar-decisions", .geminiCalendar), ("gemini-meal-photo-decisions", .geminiMealPhotos),
    ]

    private func start(_ body: String, apiKey: String, requestId: String,
                       purpose: CalendarDecisionsRequest.Purpose,
                       resolver resolve: @escaping RCTPromiseResolveBlock,
                       rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        lock.lock()
        let calendar = purpose.isCalendar
        guard let prefix = Self.prefixes.first(where: { $0.1 == purpose })?.0 else {
            lock.unlock()
            reject("DECISIONS_REQUEST_UNAVAILABLE", "Classification request is unavailable.", nil)
            return
        }
        let pattern = "^\(prefix)-[0-9]{10,16}-[1-9][0-9]{0,12}$"
        // Shared total stays four. Three Diet batches leave capacity for Calendar.
        let activeDiet = requests.keys.lazy.filter { $0.hasPrefix("meal-photo-decisions-") || $0.hasPrefix("gemini-meal-photo-decisions-") }.count
        guard !invalidated, !closedPurposes.contains(purpose),
              purpose.admits(activeTotal: requests.count, activeDiet: activeDiet),
              requestId.range(of: pattern, options: .regularExpression) != nil, requests[requestId] == nil,
              cancelled[purpose]?.contains(requestId) != true
        else {
            lock.unlock()
            reject(calendar ? "CALENDAR_REQUEST_UNAVAILABLE" : "MEAL_PHOTO_REQUEST_UNAVAILABLE",
                   calendar ? "Calendar classification request is unavailable." : "Meal photo classification request is unavailable.", nil)
            return
        }
        let request = CalendarDecisionsRequest { [weak self] result in
            if let self {
                lock.lock()
                requests.removeValue(forKey: requestId)
                lock.unlock()
            }
            switch result {
            case let .success(value): resolve(value)
            case .failure:
                reject(calendar ? "CALENDAR_REQUEST_FAILED" : "MEAL_PHOTO_REQUEST_FAILED",
                       calendar ? "Calendar classification request failed." : "Meal photo classification request failed.", nil)
            }
        }
        requests[requestId] = request
        lock.unlock()
        request.start(body: body, apiKey: apiKey, purpose: purpose)
    }

    @objc(cancel:)
    func cancel(_ requestId: String) {
        guard let purpose = Self.prefixes.first(where: {
            requestId.range(of: "^\($0.0)-[0-9]{10,16}-[1-9][0-9]{0,12}$", options: .regularExpression) != nil
        })?.1 else { return }
        lock.lock()
        let request = requests[requestId]
        // Never evict pre-registration cancellations and accidentally permit a delayed sensitive POST.
        // Fail closed at a bounded tombstone limit until this bridge is recreated.
        if cancelled[purpose, default: []].count >= 1024 {
            closedPurposes.insert(purpose)
        } else {
            cancelled[purpose, default: []].insert(requestId)
        }
        lock.unlock()
        request?.cancel()
    }

    @objc func invalidate() {
        lock.lock()
        invalidated = true
        let active = Array(requests.values)
        requests.removeAll()
        lock.unlock()
        active.forEach { $0.cancel() }
    }
}
