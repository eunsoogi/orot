import Foundation

/// The on-device folder where files are encrypted before upload.
///
/// Staged files are already encrypted with the backup key, so the folder uses
/// `completeUntilFirstUserAuthentication`: uploads can continue while the
/// device is locked. It is excluded from device backup and emptied at the start
/// and end of every run. Files are staged a few at a time (see
/// `ICloudBackupEngine`), so a backup can finish even when free space is
/// smaller than all files together.
struct ICloudBackupStaging {
    let directory: URL
    let partSize: Int
    /// Space the system can free for important work, in bytes.
    let freeSpace: () -> Int64
    private let fileManager = FileManager.default

    init(directory: URL, partSize: Int = ICloudBackupRecords.partSize, freeSpace: (() -> Int64)? = nil) {
        self.directory = directory
        self.partSize = partSize
        self.freeSpace = freeSpace ?? {
            let values = try? directory.deletingLastPathComponent()
                .resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            return values?.volumeAvailableCapacityForImportantUsage ?? 0
        }
    }

    /// Creates the folder and removes anything an interrupted run left behind.
    func reset() throws {
        if fileManager.fileExists(atPath: directory.path) {
            try fileManager.removeItem(at: directory)
        }
        try ensure()
    }

    /// Creates the folder when it does not exist, keeping its contents.
    func ensure() throws {
        guard !fileManager.fileExists(atPath: directory.path) else { return }
        try fileManager.createDirectory(
            at: directory,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var target = directory
        try target.setResourceValues(values)
    }

    func clear() {
        try? fileManager.removeItem(at: directory)
    }

    /// Space needed to stage a file of `size` bytes: the encrypted copy plus
    /// its parts when it is split, and a fixed margin for the system.
    func spaceNeeded(forPlainSize size: Int) -> Int64 {
        let sealed = Int64(size) + Int64(size / (1 << 20) + 2) * 64 + 1024
        let copies: Int64 = size > partSize ? 2 : 1
        return sealed * copies + 64 * 1024 * 1024
    }

    func hasRoom(forPlainSize size: Int) -> Bool {
        freeSpace() >= spaceNeeded(forPlainSize: size)
    }

    /// Encrypts `source` into the folder and splits it into upload parts,
    /// unless `splits` is false (a snapshot manifest is one asset).
    func seal(
        _ source: URL,
        blobID: String,
        kind: ICloudBackupBlob.Kind,
        key: BackupKeyMaterial,
        splits: Bool = true,
    ) throws -> ICloudBackupStagedBlob {
        let sealed = directory.appendingPathComponent("\(blobID).orbk")
        let digest = try BackupEnvelope.encrypt(
            source: source,
            destination: sealed,
            blobID: blobID,
            backupKey: key.key,
            keyID: key.keyID,
            destinationAttributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        )
        let parts = splits ? try split(sealed, size: digest.cipherSize) : [sealed]
        let blob = ICloudBackupBlob(
            blobID: blobID,
            kind: kind,
            partCount: parts.count,
            cipherSize: digest.cipherSize,
            cipherSHA256: digest.cipherSHA256,
            keyID: key.keyID,
        )
        return ICloudBackupStagedBlob(blob: blob, parts: parts)
    }

    func remove(_ staged: ICloudBackupStagedBlob) {
        for part in staged.parts {
            try? fileManager.removeItem(at: part)
        }
    }

    /// A file that fits in one part is uploaded as is; larger files are copied
    /// into numbered parts and the joined copy is removed.
    private func split(_ sealed: URL, size: Int) throws -> [URL] {
        guard size > partSize else { return [sealed] }
        let input = try FileHandle(forReadingFrom: sealed)
        defer {
            try? input.close()
            try? fileManager.removeItem(at: sealed)
        }
        var parts: [URL] = []
        while let chunk = try input.read(upToCount: partSize), !chunk.isEmpty {
            let part = sealed.appendingPathExtension("\(parts.count)")
            try chunk.write(to: part, options: [.withoutOverwriting])
            parts.append(part)
        }
        return parts
    }
}
