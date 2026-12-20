import Foundation
import React
import UIKit
import UniformTypeIdentifiers

/// Presents the user-selected file picker and returns only locally extracted text and provenance.
@objc(MedicalDocumentImportModule)
public final class MedicalDocumentImportModule: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private let fileStore = MedicalDocumentFileStore()
    private let photoPicker = MedicalDocumentPhotoPicker()
    private var pendingPicker: UIDocumentPickerViewController?
    private var pendingPromise: (resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock)?

    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(pickMedicalDocument:rejecter:)
    public func pickMedicalDocument(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard pendingPromise == nil, !photoPicker.isActive else {
                reject("IMPORT_FAILED", "A document selection is already active.", nil)
                return
            }
            guard let anchor = WindowPresentationAnchor.resolve() else {
                reject("IMPORT_FAILED", "The document picker is unavailable.", nil)
                return
            }

            let picker = UIDocumentPickerViewController(
                forOpeningContentTypes: [.pdf, .plainText],
                asCopy: false,
            )
            do {
                // Only the native test Simulator build sees this synthetic fixture; production keeps UIKit's normal entry location.
                picker.directoryURL = try MedicalDocumentPickerTestFixtures.prepareDirectoryIfRequested()
            } catch {
                reject("IMPORT_FAILED", "The synthetic document picker fixture is unavailable.", nil)
                return
            }
            picker.allowsMultipleSelection = false
            picker.delegate = self
            pendingPicker = picker
            pendingPromise = (resolve, reject)
            anchor.present(picker) { [weak self] presented in
                guard !presented, let promise = self?.finishPicker(picker) else { return }
                anchor.dismissRejectedMedicalDocumentPicker(picker)
                promise.reject("IMPORT_FAILED", "The document picker could not be presented.", nil)
            }
            picker.presentationController?.delegate = self
        }
    }

    @objc(pickMedicalDocumentPhoto:rejecter:)
    public func pickMedicalDocumentPhoto(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        pickPhoto(.document, resolve: resolve, reject: reject)
    }

    func pickPhoto(_ mode: MedicalDocumentPhotoPicker.Mode, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            guard self.pendingPromise == nil, !self.photoPicker.isActive,
                  let anchor = WindowPresentationAnchor.resolve()
            else {
                reject("IMPORT_FAILED", "The photo picker is unavailable.", nil)
                return
            }
            self.photoPicker.present(from: anchor, mode: mode) { result in
                switch result {
                case let .success(document): resolve(document as Any? ?? NSNull())
                case let .failure(error): MedicalDocumentImportErrorMapper.reject(reject, error: error)
                }
            }
        }
    }

    /// Reads a previously saved photo by source identity without exposing its protected file path.
    @objc(loadMedicalDocumentOriginalPhoto:expectedContentHash:resolver:rejecter:)
    public func loadMedicalDocumentOriginalPhoto(
        _ sourceID: String,
        expectedContentHash: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.originalPhoto(
                sourceID: sourceID,
                expectedContentHash: expectedContentHash,
            )
        }
    }

    @objc(discardMedicalDocument:resolver:rejecter:)
    public func discardMedicalDocument(
        _ sourceID: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.discard(sourceID)
            return NSNull()
        }
    }

    /// A restored database can retain provenance after its excluded original file is absent.
    @objc(ensureMedicalDocumentOriginal:stagedSourceID:expectedContentHash:resolver:rejecter:)
    public func ensureMedicalDocumentOriginal(
        _ retainedSourceID: String,
        stagedSourceID: String,
        expectedContentHash: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.ensureOriginal(
                retainedSourceID: retainedSourceID,
                stagedSourceID: stagedSourceID,
                expectedContentHash: expectedContentHash,
            )
            return NSNull()
        }
    }

    @objc(reconcileMedicalDocumentFiles:resolver:rejecter:)
    public func reconcileMedicalDocumentFiles(
        _ sourceIDs: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.reconcile(sourceIDs: sourceIDs)
            return NSNull()
        }
    }

    @objc(stageMedicalDocumentDeletion:resolver:rejecter:)
    public func stageMedicalDocumentDeletion(
        _ sourceID: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.stage(sourceID)
            return NSNull()
        }
    }

    @objc(restoreMedicalDocumentDeletion:resolver:rejecter:)
    public func restoreMedicalDocumentDeletion(
        _ sourceID: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.restore(sourceID)
            return NSNull()
        }
    }

    @objc(commitMedicalDocumentDeletion:resolver:rejecter:)
    public func commitMedicalDocumentDeletion(
        _ sourceID: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try self.fileStore.commit(sourceID)
            return NSNull()
        }
    }

    public func documentPicker(
        _ picker: UIDocumentPickerViewController,
        didPickDocumentsAt urls: [URL],
    ) {
        guard let promise = finishPicker(picker) else { return }
        guard let url = urls.first else {
            promise.reject("IMPORT_FAILED", "No document was selected.", nil)
            return
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            do {
                guard let self else { throw MedicalDocumentFileStoreFailure.directoryUnavailable }
                let document = try importDocument(at: url)
                promise.resolve(document)
            } catch {
                MedicalDocumentImportErrorMapper.reject(promise.reject, error: error)
            }
        }
    }

    public func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) {
        finishPicker(picker)?.resolve(NSNull())
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard let picker = presentationController.presentedViewController as? UIDocumentPickerViewController else { return }
        documentPickerWasCancelled(picker)
    }

    private func importDocument(at url: URL) throws -> [String: Any] {
        let ext = url.pathExtension.lowercased()
        guard ext == "pdf" || ext == "txt" else {
            throw MedicalDocumentExtractionFailure.unsupportedDocument
        }
        let data = try MedicalDocumentScopedFileReader.read(at: url)
        let extraction = try MedicalDocumentTextExtractor.extract(data: data, fileExtension: ext)
        let identifier = UUID().uuidString.lowercased()
        try fileStore.store(data: data, identifier: identifier, fileExtension: ext)
        return [
            "id": identifier,
            "displayName": url.lastPathComponent,
            "contentHash": extraction.contentHash,
            "sections": extraction.sections.map(\.bridgeValue),
        ]
    }

    private func perform(
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock,
        operation: @escaping () throws -> Any,
    ) {
        DispatchQueue.global(qos: .utility).async {
            do {
                try resolve(operation())
            } catch {
                MedicalDocumentImportErrorMapper.reject(reject, error: error)
            }
        }
    }

    private func finishPicker(_ picker: UIDocumentPickerViewController) -> (resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock)? {
        guard pendingPicker === picker else { return nil }
        pendingPicker = nil
        defer { pendingPromise = nil }
        return pendingPromise
    }
}
