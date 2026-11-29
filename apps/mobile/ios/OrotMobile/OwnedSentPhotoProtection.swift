import Foundation

extension OwnedSentPhotoFiles.Protection {
    static var device: Self {
        Self(apply: { url in
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
            var target = url
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try target.setResourceValues(flags)
        }, verify: { url in
            let values = try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.fileProtectionKey, .isExcludedFromBackupKey])
            let raw = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey]
            return values.isExcludedFromBackup == true
                && (raw == nil ? values.fileProtection == .complete :
                    (raw as? FileProtectionType) == .complete && (values.fileProtection == nil || values.fileProtection == .complete))
        })
    }
}
