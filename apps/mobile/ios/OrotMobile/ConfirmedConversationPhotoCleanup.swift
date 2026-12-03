import Darwin
import Foundation
import React
import UIKit

extension ConversationStoredPhotoModule {
    @objc(discardConfirmedSource:resolver:rejecter:)
    func discardConfirmedSource(_ source: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            let app = UIApplication.shared
            guard app.applicationState == .active, app.isProtectedDataAvailable,
                  let registry = self.moduleRegistry,
                  let owner = OrotCanonicalEncounterStore(moduleRegistry: registry)
            else { resolve(false); return }
            let protection = Protection()
            let center = NotificationCenter.default
            let tokens = [UIApplication.protectedDataWillBecomeUnavailableNotification, UIApplication.willResignActiveNotification].map { event in
                center.addObserver(forName: event, object: nil, queue: nil) { _ in protection.retire() }
            }
            Self.worker.async {
                // Keep the canonical writer fence across the bounded, exact file operation.
                let removed = owner.withPendingConversationPhotoCleanup(source: source) {
                    protection.publishWhileCurrent {
                        do {
                            try MedicalDocumentFileStore().discardConfirmedOriginal(source)
                            return true
                        } catch {
                            return false
                        }
                    }
                }
                DispatchQueue.main.async {
                    tokens.forEach(center.removeObserver)
                    resolve(removed && protection.isCurrent() && app.isProtectedDataAvailable && app.applicationState == .active)
                }
            }
        }
    }
}

extension MedicalDocumentFileStore {
    /// A confirmed cleanup distinguishes an absent original from an inaccessible one.
    func discardConfirmedOriginal(_ sourceID: String) throws {
        let id = try normalizedIdentifier(sourceID)
        guard id == sourceID else { throw MedicalDocumentFileStoreFailure.invalidIdentifier }
        let root = try originalDirectoryLocation()
        var state = stat()
        if lstat(root.path, &state) != 0 {
            guard errno == ENOENT else { throw MedicalDocumentFileStoreFailure.cleanupFailed }
            return
        }
        guard (state.st_mode & S_IFMT) == S_IFDIR, MedicalDocumentPhotoThumbnail.hasDeviceProtection(root)
        else { throw MedicalDocumentFileStoreFailure.fileProtectionUnavailable }
        for ext in Self.supportedExtensions {
            for name in [id, Self.pendingPrefix + id] {
                let path = root.appendingPathComponent(name).appendingPathExtension(ext)
                if lstat(path.path, &state) != 0 {
                    guard errno == ENOENT else { throw MedicalDocumentFileStoreFailure.cleanupFailed }
                    continue
                }
                guard (state.st_mode & S_IFMT) == S_IFREG, state.st_nlink == 1,
                      MedicalDocumentPhotoThumbnail.hasDeviceProtection(path)
                else { throw MedicalDocumentFileStoreFailure.fileProtectionUnavailable }
                guard unlink(path.path) == 0 || errno == ENOENT
                else { throw MedicalDocumentFileStoreFailure.cleanupFailed }
            }
        }
    }
}
