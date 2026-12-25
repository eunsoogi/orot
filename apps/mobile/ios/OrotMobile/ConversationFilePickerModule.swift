import Foundation
import React
import UIKit

/// React Native bridge for explicit local document selection bound to one Conversation draft.
/// Staging returns display-safe metadata only. A send takes the staged file once, either as
/// the original (`consumeVerifiedOriginal`) or as its text (`consumeVerifiedLocalText`).
@objc(ConversationFilePickerModule)
public final class ConversationFilePickerModule: NSObject {
    private var drafts = [String: ConversationFileDraft]()
    private var activePickers = [String: ConversationFilePicker]()
    @MainActor private lazy var localRead = ConversationLocalFileRead()

    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(pickFile:maximumBytes:resolver:rejecter:)
    public func pickFile(
        _ draftKey: String,
        maximumBytes: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        let limit = maximumBytes.intValue
        Task { @MainActor [weak self] in
            guard let self else {
                reject("UNAVAILABLE", "The file picker is unavailable.", nil)
                return
            }
            invalidateOnMain(draftKey)
            guard let draft = ConversationFileDraft(maximumBytes: limit) else {
                reject("INVALID_SIZE", "A positive recipient file size limit is required.", nil)
                return
            }
            guard let presenter = Self.activePresenter() else {
                draft.invalidate()
                reject("UNAVAILABLE", "The document picker cannot be presented right now.", nil)
                return
            }
            guard let picker = ConversationFilePicker(draft: draft, completion: { [weak self] outcome in
                Task { @MainActor in
                    // A cancellation can settle after a replacement picker has claimed the same key.
                    guard let owner = self, owner.drafts[draftKey] === draft else {
                        resolve(NSNull())
                        return
                    }
                    owner.activePickers.removeValue(forKey: draftKey)
                    switch outcome {
                    case let .selected(receipt, name):
                        resolve([
                            "id": receipt.id.uuidString,
                            "mediaType": receipt.mediaType,
                            "byteCount": receipt.byteCount,
                            "name": name,
                        ])
                    case .cancelled:
                        resolve(NSNull())
                    case let .rejected(failure):
                        let code = Self.errorCode(for: failure)
                        reject(code, "The selected file could not be staged.", nil)
                    }
                }
            }) else {
                draft.invalidate()
                reject("UNAVAILABLE", "A file selection is already active for this draft.", nil)
                return
            }

            drafts[draftKey] = draft
            activePickers[draftKey] = picker
            presenter.present(picker.controller, animated: true) {
                guard picker.controller.presentingViewController === presenter else {
                    picker.cancel()
                    return
                }
            }
        }
    }

    @objc(removeFile:receiptId:resolver:rejecter:)
    public func removeFile(
        _ draftKey: String,
        receiptId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        Task { @MainActor [weak self] in
            if let uuid = UUID(uuidString: receiptId) {
                self?.localRead.cancel(draftKey: draftKey, receipt: uuid)
                self?.drafts[draftKey]?.remove(uuid)
            }
            resolve(NSNull())
        }
    }

    @objc(invalidateDraft:resolver:rejecter:)
    public func invalidateDraft(
        _ draftKey: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        Task { @MainActor [weak self] in
            self?.invalidateOnMain(draftKey)
            resolve(NSNull())
        }
    }

    /// The original for a model that takes documents, with the text this device could
    /// extract from it. Missing text never withholds the original.
    @objc(consumeVerifiedOriginal:receiptId:mediaType:byteCount:resolver:rejecter:)
    public func consumeVerifiedOriginal(
        _ draftKey: String,
        receiptId: String,
        mediaType: String,
        byteCount: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        consume(draftKey, receiptId, mediaType, byteCount.intValue, resolve, reject) { bytes, extracted in
            try ConversationFilePayload.original(
                bytes, mediaType: mediaType, contentHash: MedicalDocumentFileStore.contentHash(bytes),
                extracted: extracted,
            )
        }
    }

    /// Only the extracted text. The original stays in native memory and is dropped.
    @objc(consumeVerifiedLocalText:receiptId:mediaType:byteCount:resolver:rejecter:)
    public func consumeVerifiedLocalText(
        _ draftKey: String,
        receiptId: String,
        mediaType: String,
        byteCount: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        consume(draftKey, receiptId, mediaType, byteCount.intValue, resolve, reject) { _, extracted in
            try ConversationFilePayload.text(extracted)
        }
    }

    /// Takes the staged bytes once, reads their text on the device and hands both to `project`.
    /// Losing the draft or the protection generation returns nothing, for either caller.
    private func consume(
        _ draftKey: String,
        _ receiptId: String,
        _ mediaType: String,
        _ expectedBytes: Int,
        _ resolve: @escaping RCTPromiseResolveBlock,
        _ reject: @escaping RCTPromiseRejectBlock,
        project: @escaping (Data, Result<MedicalDocumentExtraction, Error>) throws -> [String: Any],
    ) {
        guard expectedBytes > 0, expectedBytes <= 10 * 1024 * 1024 else {
            reject("INVALID_SIZE", "The local file is too large.", nil)
            return
        }
        Task { @MainActor [weak self] in
            guard let self, !localRead.isBusy,
                  let generation = Self.protectionGeneration(),
                  let uuid = UUID(uuidString: receiptId),
                  let draft = drafts[draftKey],
                  let ext = ["application/pdf": "pdf", "text/plain": "txt"][mediaType],
                  let bytes = draft.consumeVerifiedOriginal(.init(
                      id: uuid, mediaType: mediaType, byteCount: expectedBytes,
                  )),
                  bytes.count == expectedBytes
            else {
                let code = self?.localRead.isBusy == true ? "BUSY" : "UNAVAILABLE"
                reject(code, "No protected file draft matches this request.", nil)
                return
            }
            let extracted: Result<MedicalDocumentExtraction, Error>
            do {
                extracted = try await .success(localRead.extract(bytes, extension: ext, draftKey: draftKey, receipt: uuid))
            } catch {
                extracted = .failure(error)
            }
            let owned = drafts[draftKey] === draft
            if owned {
                invalidateOnMain(draftKey)
            }
            do {
                guard owned, Self.protectionGeneration() == generation else { throw CancellationError() }
                var payload = try project(bytes, extracted)
                payload.merge(["receiptId": receiptId, "mediaType": mediaType, "byteCount": expectedBytes]) { $1 }
                resolve(payload)
            } catch {
                reject(Self.errorCode(for: error), "The selected file read did not complete.", nil)
            }
        }
    }

    @MainActor
    private static func protectionGeneration() -> String? {
        let app = UIApplication.shared
        return (app.delegate as? AppDelegate)?.currentEncounterProtectionGeneration(in: app)
    }

    @MainActor
    private func invalidateOnMain(_ draftKey: String) {
        localRead.cancel(draftKey: draftKey)
        activePickers.removeValue(forKey: draftKey)?.cancel()
        drafts.removeValue(forKey: draftKey)?.invalidate()
    }

    private static func errorCode(for failure: Error) -> String {
        if failure is CancellationError {
            return "CANCELLED"
        }
        if (failure as? MedicalDocumentExtractionFailure)?.code == "INVALID_SIZE" {
            return "INVALID_SIZE"
        }
        return switch failure as? ConversationFileValidation.Failure {
        case .unsupportedType: "UNSUPPORTED_TYPE"
        case .invalidSize: "INVALID_SIZE"
        case .invalidContent, nil: "INVALID_CONTENT"
        case .unavailable: "UNAVAILABLE"
        }
    }

    @MainActor
    private static func activePresenter() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
        let keyWindow = activeScene?.windows.first(where: \.isKeyWindow) ?? activeScene?.windows.first
        var presenter = keyWindow?.rootViewController
        while let presented = presenter?.presentedViewController {
            presenter = presented
        }
        return presenter
    }
}
