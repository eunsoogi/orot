import Foundation
import React
#if canImport(FoundationModels)
    import FoundationModels
#endif

@objc(AppleFoundationModelsModule)
public final class AppleFoundationModelsModule: RCTEventEmitter {
    // Request slots are internal so the image input extension shares cancellation.
    private let lock = NSLock()
    private var requests: [String: AppleFoundationModelsRequestSlot] = [:]

    @objc override public static func requiresMainQueueSetup() -> Bool {
        false
    }

    override public func supportedEvents() -> [String]! {
        ["AppleFoundationModelsEvent"]
    }

    @objc(getAvailability:rejecter:)
    public func getAvailability(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        resolve(observedAvailability([:], stage: .availability))
    }

    @objc(getPrivateCloudComputeAvailability:rejecter:)
    public func getPrivateCloudComputeAvailability(_ resolve: @escaping RCTPromiseResolveBlock,
                                                   rejecter _: @escaping RCTPromiseRejectBlock)
    {
        resolve(observedAvailability(["modelRoute": "private-cloud-compute"], stage: .availability))
    }

    @objc(generate:requestId:resolver:rejecter:)
    public func generate(_ payload: NSDictionary, requestId: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                         rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        generateBound(payload, requestId: requestId, resolve: resolve, reject: reject)
    }

    @objc(generateEncounterPage:requestId:receipt:page:resolver:rejecter:)
    public func generateEncounterPage(_ payload: NSDictionary, requestId: String, receipt: [AnyHashable: Any],
                                      page: Int, resolver resolve: @escaping RCTPromiseResolveBlock,
                                      rejecter reject: @escaping RCTPromiseRejectBlock)
    {
        guard payload["modelRoute"] == nil, payload["profile"] == nil,
              payload["mode"] as? String == "structured", let prompt = payload["prompt"] as? String
        else {
            rejectApplePromise(reject, appleFoundationModelsFailure("INVALID_REQUEST", "Invalid protected page request.", nil))
            return
        }
        generateBound(payload, requestId: requestId, resolve: resolve, reject: reject) { [weak self] consume in
            guard let registry = self?.moduleRegistry else { return false }
            return OrotAppleTranscriptPages.validateModelReceipt(
                receipt, page: page, consume: consume, moduleRegistry: registry,
            ) { rows, source in
                AppleTranscriptPageProjection.matches(prompt: prompt, rows: rows, source: source)
            }
        }
    }

    private func generateBound(_ payload: NSDictionary, requestId: String, resolve: @escaping RCTPromiseResolveBlock,
                               reject: @escaping RCTPromiseRejectBlock, admission: (@MainActor (Bool) -> Bool)? = nil)
    {
        #if canImport(FoundationModels)
            guard #available(iOS 26.0, *) else { rejectApplePromise(reject, appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Foundation Models requires iOS 26.", "unsupportedDevice")); return }
            let status = observedAvailability(payload, stage: .generatePreflight)["status"] as? String ?? "unsupportedDevice"
            guard status == "available" else { rejectApplePromise(reject, appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Apple Foundation Models is unavailable.", status)); return }
            let completion: (NSDictionary?, NSError?) -> Void = { value, error in
                if let error {
                    rejectApplePromise(reject, error)
                } else {
                    resolve(value ?? NSDictionary())
                }
            }
            guard let slot = register(requestId, completion, nil) else {
                rejectApplePromise(reject, appleFoundationModelsFailure("INVALID_REQUEST", "Duplicate request id.", nil)); return
            }
            let task = Task { [weak self] in
                guard let self, isActive(slot) else { return }
                do {
                    let result = try await AppleFoundationModelsSession.generate(payload, requestId: requestId, admission: admission)
                    if let admission, await !(MainActor.run(body: { admission(false) })) {
                        throw appleFoundationModelsFailure("INVALID_REQUEST", "Protected page retired.", nil)
                    }
                    if finish(slot) {
                        completion(result as NSDictionary, nil)
                    }
                } catch {
                    if finish(slot) {
                        AppleNativeToolTrace.reportFailure(payload, stage: .generate, category: appleFoundationModelsFailureCategory(error))
                        completion(nil, appleFoundationModelsNativeFailure(error))
                    }
                }
            }
            attach(task, slot)
        #else
            rejectApplePromise(reject, appleFoundationModelsFailure("APPLE_MODEL_UNAVAILABLE", "Foundation Models is unavailable.", "unsupportedDevice"))
        #endif
    }

    @objc(startStream:requestId:)
    public func startStream(_ payload: NSDictionary, requestId: String) {
        let event: (NSDictionary) -> Void = { [weak self] value in
            DispatchQueue.main.async { [weak self] in
                self?.sendEvent(withName: "AppleFoundationModelsEvent", body: ["requestId": requestId, "packet": value])
            }
        }
        #if canImport(FoundationModels)
            guard #available(iOS 26.0, *) else { event(appleFoundationModelsPacket("error", "APPLE_MODEL_UNAVAILABLE", "Foundation Models requires iOS 26.", "unsupportedDevice")); return }
            let status = observedAvailability(payload, stage: .streamPreflight)["status"] as? String ?? "unsupportedDevice"
            guard status == "available" else { event(appleFoundationModelsPacket("error", "APPLE_MODEL_UNAVAILABLE", "Apple Foundation Models is unavailable.", status)); return }
            guard let slot = register(requestId, nil, event) else { event(appleFoundationModelsPacket("error", "INVALID_REQUEST", "Duplicate request id.", nil)); return }
            let task = Task { [weak self] in
                guard let self, isActive(slot) else { return }
                do {
                    guard let response = try await stream(payload, slot) else { return }
                    if finish(slot) {
                        slot.event?(["type": "completed", "response": response] as NSDictionary)
                    }
                } catch {
                    if finish(slot) {
                        AppleNativeToolTrace.reportFailure(payload, stage: .stream, category: appleFoundationModelsFailureCategory(error))
                        event(appleFoundationModelsErrorPacket(error))
                    }
                }
            }
            attach(task, slot)
        #else
            event(appleFoundationModelsPacket("error", "APPLE_MODEL_UNAVAILABLE", "Foundation Models is unavailable.", "unsupportedDevice"))
        #endif
    }

    @objc(cancel:)
    public func cancel(_ requestId: String) {
        AppleNativeToolRegistry.shared.cancel(requestId)
        lock.lock()
        guard let slot = requests[requestId], !slot.finished else { lock.unlock(); return }
        slot.cancelled = true
        slot.finished = true
        requests.removeValue(forKey: requestId)
        let task = slot.task
        lock.unlock()
        task?.cancel()
        slot.completion?(nil, appleFoundationModelsFailure("APPLE_MODEL_CANCELLED", "Apple model request was cancelled.", nil))
        slot.event?(["type": "cancelled"] as NSDictionary)
    }

    override public func invalidate() {
        AppleNativeToolRegistry.shared.cancelAll()
        lock.lock(); let activeIds = Array(requests.keys); lock.unlock()
        for id in activeIds {
            cancel(id)
        }
        super.invalidate()
    }

    private func observedAvailability(_ request: NSDictionary, stage: AppleNativeToolTrace.FailureStage) -> NSDictionary {
        let result = availability(request)
        if let status = result["status"] as? String, status != "available" {
            AppleNativeToolTrace.reportFailure(request, stage: stage, category: AppleNativeToolTrace.closedAvailability(status))
        }
        // Preserve the native bridge's Objective-C return contract.
        return result as NSDictionary
    }

    private func availability(_ request: NSDictionary = [:]) -> [String: Any] {
        #if canImport(FoundationModels)
            if #available(iOS 26.0, *) {
                if request["modelRoute"] as? String == "private-cloud-compute" {
                    return AppleFoundationModelsSession.privateCloudAvailability()
                }
                return AppleFoundationModelsSession.availability()
            }
        #endif
        return ["status": request["modelRoute"] as? String == "private-cloud-compute" ? "unsupportedOS" : "unsupportedDevice"]
    }

    #if canImport(FoundationModels)
        @available(iOS 26.0, *)
        private func stream(_ payload: NSDictionary, _ slot: AppleFoundationModelsRequestSlot) async throws -> [String: Any]? {
            try await AppleFoundationModelsSession.stream(payload, requestId: slot.id) { current in
                if Task.isCancelled {
                    return false
                }
                return self.emitIfActive(slot, ["type": "snapshot", "text": current] as NSDictionary)
            }
        }
    #endif

    func register(_ id: String, _ completion: ((NSDictionary?, NSError?) -> Void)?,
                  _ event: ((NSDictionary) -> Void)?) -> AppleFoundationModelsRequestSlot?
    {
        lock.lock(); defer { lock.unlock() }
        guard requests[id] == nil else { return nil }
        let slot = AppleFoundationModelsRequestSlot(id, completion, event)
        requests[id] = slot
        return slot
    }

    func attach(_ task: Task<Void, Never>, _ slot: AppleFoundationModelsRequestSlot) {
        lock.lock()
        let cancelled = slot.cancelled || slot.finished || requests[slot.id] !== slot
        if !cancelled {
            slot.task = task
        }
        lock.unlock()
        if cancelled {
            task.cancel()
        }
    }

    func isActive(_ slot: AppleFoundationModelsRequestSlot) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return requests[slot.id] === slot && !slot.cancelled && !slot.finished
    }

    private func emitIfActive(_ slot: AppleFoundationModelsRequestSlot, _ value: NSDictionary) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard requests[slot.id] === slot, !slot.cancelled, !slot.finished else { return false }
        slot.event?(value)
        return true
    }

    func finish(_ slot: AppleFoundationModelsRequestSlot) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard requests[slot.id] === slot, !slot.cancelled, !slot.finished else { return false }
        slot.finished = true
        requests.removeValue(forKey: slot.id)
        return true
    }
}

extension OrotProviderDiagnostics {
    /// Records correlation is opt-in and accepts only fixed stages and bounded process counters.
    @objc func reportRecentAttempt(_ stage: String, outcome: String, attempt: Int, monotonicMs: Int) {
        guard ProcessDiagnosticWitness.current != nil,
              ["admission", "source_read", "reproof", "agent_catalog", "first_row"].contains(stage),
              ["started", "completed", "cancelled", "unavailable", "stale_evidence", "failed"].contains(outcome),
              (1 ... Int(Int32.max)).contains(attempt),
              (0 ... Int(Int32.max)).contains(monotonicMs) else { return }
        NSLog("OROT_RECORDS_ATTEMPT stage=%@ outcome=%@ attempt=%d monotonic_ms=%d",
              stage, outcome, Int32(attempt), Int32(monotonicMs))
    }

    @objc(readProcessWitness:rejecter:)
    func readProcessWitness(_ resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        resolve(ProcessDiagnosticWitness.current?.snapshot())
    }
}
