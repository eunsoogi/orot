import CryptoKit
import Foundation

struct LocalE5ModelFiles {
    let model: URL
    let tokenizerFolder: URL
}

struct LocalE5ModelAsset {
    let path: String
    let byteCount: Int64
    let sha256: String
}

enum LocalE5ModelAssets {
    static let identifier = "ibm-granite/granite-embedding-97m-multilingual-r2"
    static let revision = "c61e626a6255c490879d0af885078b61929d51f6"
    static let dimension = 384
    static let maximumTokens = 32768
    static let model = LocalE5ModelAsset(
        path: "onnx/model_quint8_avx2.onnx",
        byteCount: 98_247_878,
        sha256: "a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e",
    )
    static let tokenizer = LocalE5ModelAsset(
        path: "tokenizer.json",
        byteCount: 25_301_672,
        sha256: "4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f",
    )
    static let tokenizerConfig = LocalE5ModelAsset(
        path: "tokenizer_config.json",
        byteCount: 12860,
        sha256: "6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5",
    )
    static let modelConfig = LocalE5ModelAsset(
        path: "config.json",
        byteCount: 1216,
        sha256: "8591162ffb34ce71fdb1233ee511787e7cdbbc83f65822b2752c5153ee13e6a7",
    )
    static let tokenizerAssets = [tokenizer, tokenizerConfig, modelConfig]
    static let totalByteCount = model.byteCount + tokenizerAssets.reduce(Int64(0)) { $0 + $1.byteCount }
    static var cacheFiles: Set<String> {
        Set(([model] + tokenizerAssets).map { "\(LocalDataFolders.Folder.modelCache.name)/\(revision)/\($0.path)" })
    }
}

/// Keeps model files in the purgeable cache and accepts them only when both size and digest match the pinned revision.
final class LocalE5ModelAssetStore {
    private let fileManager = FileManager.default

    func prepare(
        onProgress: @escaping (Int64, Int64) -> Void,
    ) async throws -> LocalE5ModelFiles {
        let root = try cacheDirectory()
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        let modelURL = try await ensure(LocalE5ModelAssets.model, root: root, completedBefore: 0, onProgress: onProgress)
        // The official tokenizer JSON and configuration must all come from the
        // same pinned checkpoint. They are loaded as local files, never remotely.
        var completed = LocalE5ModelAssets.model.byteCount
        for asset in LocalE5ModelAssets.tokenizerAssets {
            try Task.checkCancellation()
            _ = try await ensure(asset, root: root, completedBefore: completed, onProgress: onProgress)
            completed += asset.byteCount
        }
        return LocalE5ModelFiles(model: modelURL, tokenizerFolder: root)
    }

    /// Previous E5 weights are public, reproducible cache files, not user records.
    /// Retire them only after the replacement tokenizer and ONNX session are ready.
    func retireLegacyModelCache() {
        guard let current = try? cacheDirectory() else { return }
        let legacy = current.deletingLastPathComponent()
            .appendingPathComponent("614241f622f53c4eeff9890bdc4f31cfecc418b3", isDirectory: true)
        try? fileManager.removeItem(at: legacy)
    }

    private func cacheDirectory() throws -> URL {
        guard let cache = LocalDataFolders.Folder.modelCache.location(fileManager: fileManager) else {
            throw LocalE5AssetError.cacheUnavailable
        }
        return cache.appendingPathComponent(LocalE5ModelAssets.revision, isDirectory: true)
    }

    private func ensure(
        _ asset: LocalE5ModelAsset,
        root: URL,
        completedBefore: Int64,
        onProgress: @escaping (Int64, Int64) -> Void,
    ) async throws -> URL {
        let destination = asset.path.split(separator: "/").reduce(root) {
            $0.appendingPathComponent(String($1), isDirectory: false)
        }
        try fileManager.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        if try isValid(destination, asset: asset) {
            onProgress(completedBefore + asset.byteCount, LocalE5ModelAssets.totalByteCount)
            return destination
        }

        try? fileManager.removeItem(at: destination)
        let downloadURL = URL(string: "https://huggingface.co/\(LocalE5ModelAssets.identifier)/resolve/\(LocalE5ModelAssets.revision)/\(asset.path)?download=true")!
        let temporary = try await LocalE5URLSessionDownloader().download(from: downloadURL) { written in
            onProgress(completedBefore + min(written, asset.byteCount), LocalE5ModelAssets.totalByteCount)
        }
        defer { try? fileManager.removeItem(at: temporary) }
        try Task.checkCancellation()

        guard try fileSize(temporary) == asset.byteCount, try digest(temporary) == asset.sha256 else {
            throw LocalE5AssetError.checksumMismatch(asset.path)
        }
        try fileManager.moveItem(at: temporary, to: destination)
        onProgress(completedBefore + asset.byteCount, LocalE5ModelAssets.totalByteCount)
        return destination
    }

    private func isValid(_ url: URL, asset: LocalE5ModelAsset) throws -> Bool {
        guard fileManager.fileExists(atPath: url.path), try fileSize(url) == asset.byteCount else {
            return false
        }
        return try digest(url) == asset.sha256
    }

    private func fileSize(_ url: URL) throws -> Int64 {
        let attributes = try fileManager.attributesOfItem(atPath: url.path)
        guard let size = attributes[.size] as? NSNumber else {
            throw LocalE5AssetError.fileMetadataUnavailable(url.lastPathComponent)
        }
        return size.int64Value
    }

    private func digest(_ url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let bytes = try handle.read(upToCount: 1_048_576), !bytes.isEmpty {
            try Task.checkCancellation()
            hasher.update(data: bytes)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}

enum LocalE5AssetError: LocalizedError {
    case cacheUnavailable
    case checksumMismatch(String)
    case fileMetadataUnavailable(String)

    var errorDescription: String? {
        switch self {
        case .cacheUnavailable:
            "The local model cache directory is unavailable."
        case let .checksumMismatch(path):
            "The downloaded model asset failed integrity verification: \(path)."
        case let .fileMetadataUnavailable(path):
            "The local model asset metadata is unavailable: \(path)."
        }
    }
}
