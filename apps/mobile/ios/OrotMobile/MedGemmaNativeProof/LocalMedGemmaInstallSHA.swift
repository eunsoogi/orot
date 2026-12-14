import CryptoKit
import Foundation

/// Private CryptoKit implementation for the POSIX installer's same-file hash
/// callback. No pathname, bridge, network, settings activation, or input data.
@_cdecl("orot_local_medgemma_sha256")
func localMedGemmaSHA256(_ fd: Int32, _ output: UnsafeMutablePointer<UInt8>?, _: UnsafeMutableRawPointer?) -> Bool {
    guard fd >= 0, let output else { return false }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: false)
    var digest = SHA256()
    do {
        while let bytes = try file.read(upToCount: 1_048_576), !bytes.isEmpty {
            digest.update(data: bytes)
        }
    } catch {
        return false
    }
    for (index, byte) in digest.finalize().enumerated() {
        output[index] = byte
    }
    return true
}

private final class ModelFileDigest {
    var value = SHA256()
}

/// The cancellable worker uses a private native block loop. It is not part of
/// the stock bridging header or the existing pre-turn digest path.
private func hashModelFile(
    _ fd: Int32, _ output: UnsafeMutablePointer<UInt8>?,
    _ owner: UnsafeMutableRawPointer?, _ check: OrotModelHashShouldContinue?,
) -> Bool {
    guard let output, let check else { return false }
    let digest = ModelFileDigest()
    return withExtendedLifetime(digest) {
        orot_local_medgemma_hash_fd_in_blocks(
            fd, output, Unmanaged.passUnretained(digest).toOpaque(),
            { context, input, count in
                guard let context, let input else { return false }
                let state = Unmanaged<ModelFileDigest>.fromOpaque(context).takeUnretainedValue()
                state.value.update(bufferPointer: UnsafeRawBufferPointer(start: input, count: count))
                return true
            },
            { context, output in
                guard let context, let output else { return false }
                let state = Unmanaged<ModelFileDigest>.fromOpaque(context).takeUnretainedValue()
                for (index, byte) in state.value.finalize().enumerated() {
                    output[index] = byte
                }
                return true
            },
            owner, check,
        )
    }
}

/// The already admitted native worker supplies its exact sticky owner fence.
@_cdecl("orot_local_medgemma_sha256_cancellable")
func localMedGemmaSHA256Cancellable(
    _ fd: Int32, _ output: UnsafeMutablePointer<UInt8>?, _: UnsafeMutableRawPointer?,
    _ owner: UnsafeMutableRawPointer?, _ check: OrotModelHashShouldContinue?,
) -> Bool {
    hashModelFile(fd, output, owner, check)
}

/// Hash a small canonical native manifest, not remote metadata or model bytes.
@_cdecl("orot_local_medgemma_manifest_sha256")
func localMedGemmaManifestSHA256(
    _ bytes: UnsafePointer<UInt8>?, _ count: UInt, _ output: UnsafeMutablePointer<UInt8>?,
) -> Bool {
    guard let bytes, let output, (1 ... 1024).contains(count) else { return false }
    for (index, byte) in SHA256.hash(data: Data(bytes: bytes, count: Int(count))).enumerated() {
        output[index] = byte
    }
    return true
}
