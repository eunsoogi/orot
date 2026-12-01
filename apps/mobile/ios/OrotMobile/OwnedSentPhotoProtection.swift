import Foundation

extension OwnedSentPhotoFiles.Protection {
    static var device: Self {
        Self(apply: { url in
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
            var target = url
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try target.setResourceValues(flags)
            // Some Foundation hosts expose protection only through the URL resource.
            // Set that same OS protection class when the file attribute is absent.
            if try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey] == nil {
                try (url as NSURL).setResourceValue(URLFileProtection.complete.rawValue, forKey: .fileProtectionKey)
            }
        }, verify: { url in
            let values = try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.fileProtectionKey, .isExcludedFromBackupKey])
            let raw = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey]
            return values.isExcludedFromBackup == true &&
                Self.provesCompleteProtection(attribute: raw, resource: values.fileProtection)
        })
    }

    /// Accept the typed attribute or its exact Foundation string representation.
    /// At least one source must show complete protection, and neither may disagree.
    static func provesCompleteProtection(attribute: Any?, resource: URLFileProtection?) -> Bool {
        guard let attribute else { return resource == .complete }
        let raw = (attribute as? FileProtectionType)?.rawValue ?? (attribute as? String)
        return raw == FileProtectionType.complete.rawValue && (resource == nil || resource == .complete)
    }
}
