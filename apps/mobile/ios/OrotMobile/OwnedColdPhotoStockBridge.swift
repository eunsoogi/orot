import React

extension OwnedColdPhotoDisplayModule {
    @MainActor
    func stockRuntime() -> OwnedSentPhotoStockRuntime? {
        guard !isPhotoRuntimeRetired else { return nil }
        if let stockPhotoRuntime, stockPhotoRuntime.isOpen {
            return stockPhotoRuntime
        }
        if let stockPhotoRuntime {
            stockPhotoRuntime.invalidate()
        }
        stockPhotoRuntime = nil
        guard let moduleRegistry else { return nil }
        let runtime = OwnedSentPhotoStockRuntime(registry: moduleRegistry, display: self, gate: stockPhotoGate)
        stockPhotoRuntime = runtime
        return runtime
    }

    @objc(photoRetentionSettingsState:resolver:rejecter:)
    func photoRetentionSettingsState(
        _ token: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor in await resolve(stockRuntime()?.settingsState(token: token) ?? "unavailable") }
    }

    @objc(confirmPhotoRetentionSettings:resolver:rejecter:)
    func confirmPhotoRetentionSettings(
        _ token: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor in
            guard let runtime = stockRuntime() else { resolve(false); return }
            await runtime.confirm(token: token) { resolve($0) }
        }
    }

    @objc(revokePhotoRetentionSettings:resolver:rejecter:)
    func revokePhotoRetentionSettings(
        _ token: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor in
            guard !isPhotoRuntimeRetired, OwnedPhotoSettingsAnchor.current(token) != nil else {
                resolve(false)
                return
            }
            // Do not open or read the canonical database for a revocation.
            // If Keychain fails, this runtime still loses photo access.
            let revoked = stockPhotoGate.revokeEnrollment {
                ConversationPhotoSettingsDeviceMetadata.appTarget()?.revokeRetention() == true
            }
            retireCanonicalOwner()
            resolve(revoked)
            if revoked {
                Task { @MainActor in
                    // An already-open owner may drain receipts now. Otherwise
                    // stockRuntime() will resume cleanup when it can reopen.
                    stockPhotoRuntime?.resumeCleanup()
                }
            }
        }
    }

    @objc(retirePhotoRetentionSettings:)
    func retirePhotoRetentionSettings(_ token: String) -> NSNumber {
        OwnedPhotoSettingsAnchor.retire(token)
        return true
    }

    @objc(retirePhotoRetentionAuthorization)
    func retirePhotoRetentionAuthorization() -> NSNumber {
        stockPhotoGate.invalidate()
        return true
    }
}
