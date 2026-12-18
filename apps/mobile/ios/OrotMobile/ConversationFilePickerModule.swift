import Foundation
import React
import UIKit

/// React Native bridge for explicit local document selection bound to one Conversation draft.
/// Staging returns display-safe metadata only; bytes leave native memory only via
/// `consumeVerifiedOriginal` at approved send time.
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
                    case let .selected(receipt):
                        resolve([
                            "id": receipt.id.uuidString,
                            "mediaType": receipt.mediaType,
                            "byteCount": receipt.byteCount,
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

    @objc(consumeVerifiedOriginal:receiptId:mediaType:byteCount:resolver:rejecter:)
    public func consumeVerifiedOriginal(
        _ draftKey: String,
        receiptId: String,
        mediaType: String,
        byteCount: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        let expectedBytes = byteCount.intValue
        Task { @MainActor [weak self] in
            guard let self,
                  let uuid = UUID(uuidString: receiptId),
                  let draft = drafts[draftKey]
            else {
                reject("UNAVAILABLE", "No active file draft matches this request.", nil)
                return
            }
            let receipt = ConversationFileDraft.Receipt(
                id: uuid,
                mediaType: mediaType,
                byteCount: expectedBytes,
            )
            guard let bytes = draft.consumeVerifiedOriginal(receipt),
                  bytes.count == expectedBytes
            else {
                reject("UNAVAILABLE", "The staged file no longer matches the live draft receipt.", nil)
                return
            }
            var payload: [String: Any] = [
                "base64": bytes.base64EncodedString(),
                "mediaType": receipt.mediaType,
                "byteCount": bytes.count,
            ]
            if receipt.mediaType == "text/plain" {
                guard let utf8Text = String(data: bytes, encoding: .utf8), !utf8Text.isEmpty else {
                    invalidateOnMain(draftKey)
                    reject("INVALID_CONTENT", "The staged text file could not be decoded as UTF-8.", nil)
                    return
                }
                payload["utf8Text"] = utf8Text
            }
            invalidateOnMain(draftKey)
            resolve(payload)
        }
    }

    @objc(consumeVerifiedLocalText:receiptId:mediaType:byteCount:resolver:rejecter:)
    public func consumeVerifiedLocalText(
        _ draftKey: String,
        receiptId: String,
        mediaType: String,
        byteCount: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        let expectedBytes = byteCount.intValue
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
            let extraction: MedicalDocumentExtraction
            do {
                extraction = try await localRead.extract(bytes, extension: ext, draftKey: draftKey, receipt: uuid)
            } catch {
                if drafts[draftKey] === draft { invalidateOnMain(draftKey) }
                let code = error is CancellationError ? "CANCELLED"
                    : ((error as? MedicalDocumentExtractionFailure)?.code == "INVALID_SIZE" ? "INVALID_SIZE" : "INVALID_CONTENT")
                reject(code, "The selected file read did not complete.", nil)
                return
            }
            guard drafts[draftKey] === draft else {
                reject("CANCELLED", "File read ownership changed.", nil)
                return
            }
            invalidateOnMain(draftKey)
            guard Self.protectionGeneration() == generation else {
                reject("CANCELLED", "The protected file is no longer available.", nil)
                return
            }
            resolve([
                "receiptId": receiptId,
                "mediaType": mediaType,
                "byteCount": expectedBytes,
                "contentHash": extraction.contentHash,
                "sections": extraction.sections.map { section in
                    var value = ["text": section.text] as [String: Any]
                    if let page = section.pageNumber { value["pageNumber"] = page }
                    return value
                },
            ])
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

    private static func errorCode(for failure: ConversationFileValidation.Failure) -> String {
        switch failure {
        case .unsupportedType: "UNSUPPORTED_TYPE"
        case .invalidSize: "INVALID_SIZE"
        case .invalidContent: "INVALID_CONTENT"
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
