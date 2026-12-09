import Foundation

extension MealPhotoFileStore {
    /// Applies complete protection and the requested backup setting, then reads both back.
    /// The display copy, thumbnail, and directory stay in device backup; only the stamped
    /// copy, rebuilt from the display copy on demand, is excluded. Absent FileManager
    /// metadata (seen on Simulator volumes) may fall back to the URL value; a present but
    /// weaker value always fails closed.
    func protect(_ url: URL, excludedFromBackup: Bool = false) throws {
        let raw: Any?
        do {
            try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
            raw = try fileManager.attributesOfItem(atPath: url.path)[.protectionKey]
            if raw == nil {
                try (url as NSURL).setResourceValue(URLFileProtection.complete.rawValue, forKey: .fileProtectionKey)
            }
        } catch {
            NSLog("meal-photo-protection: verification-failed")
            throw MealPhotoFileStoreFailure.fileProtectionUnavailable
        }
        let observed = try? URL(fileURLWithPath: url.path).resourceValues(forKeys: [.fileProtectionKey])
        let isProtected = raw == nil
            ? observed?.fileProtection == .complete
            : (raw as? FileProtectionType) == .complete
            && (observed?.fileProtection == nil || observed?.fileProtection == .complete)
        guard isProtected else {
            NSLog("meal-photo-protection: protected=0")
            throw MealPhotoFileStoreFailure.fileProtectionUnavailable
        }
        do {
            var mutableURL = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = excludedFromBackup
            try mutableURL.setResourceValues(values)
            let backup = try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
            guard backup.isExcludedFromBackup == excludedFromBackup else {
                throw MealPhotoFileStoreFailure.backupEligibilityUnavailable
            }
        } catch {
            NSLog("meal-photo-protection: backup-eligible=0")
            throw MealPhotoFileStoreFailure.backupEligibilityUnavailable
        }
    }
}
