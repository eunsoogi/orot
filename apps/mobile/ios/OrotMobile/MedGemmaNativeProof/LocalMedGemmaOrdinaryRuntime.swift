import Foundation
#if os(iOS) && (OROT_LITERT_PAIRED_CPU_V2_LINKED || OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION) && canImport(OrotLiteRTVerifiedLinkage)
    import OrotLiteRTVerifiedLinkage
#endif
#if os(iOS) && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
    import CryptoKit
#endif

#if OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER && (OROT_LITERT_SIGNED_PRODUCT_SETUP || OROT_LITERT_SIGNED_ORDINARY_OWNER || OROT_LITERT_PRODUCT_SETUP || OROT_LITERT_ORDINARY_TURN_OWNER)
    #error("Typed runtime package witness cannot enable a product or ordinary owner")
#endif

#if OROT_LITERT_TYPED_PRODUCT_ADMISSION && (!OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER || !OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    #error("Typed product admission requires reviewed signed typed runtime")
#endif

enum LocalMedGemmaOrdinaryRuntime {
    struct Input: Sendable {
        let text: String
        let isMessageEnvelope: Bool

        init?(_ value: Any) {
            if let text = value as? String {
                // Text entered by a person is never interpreted as role metadata.
                self.text = text
                isMessageEnvelope = false
            } else if let envelope = value as? [String: Any], envelope.count == 1,
                      let json = envelope["messageEnvelope"] as? String
            {
                text = json
                isMessageEnvelope = true
            } else { return nil }
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  text.utf8.count <= 16 * 1024
            else { return nil }
        }
    }
    enum Outcome: Equatable, Sendable {
        case complete(String)
        case cancelled
        case unavailable
    }

    /// The build switch must ship only with the matching independently audited
    /// runtime pair. It remains absent from all stock Xcode configurations.
    static var linkedVerifiedV2: Bool {
        #if os(iOS) && OROT_LITERT_PAIRED_CPU_V2_LINKED && canImport(OrotLiteRTVerifiedLinkage)
            guard #available(iOS 17, *), let frameworks = Bundle.main.privateFrameworksURL
            else { return false }
            return frameworks.withUnsafeFileSystemRepresentation {
                OrotLiteRTHasLinkedEmbeddedVerifiedV2($0)
            }
        #else
            return false
        #endif
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        /// This is immutable signed-package evidence, not scene/install/permission state.
        private final class TypedPackageProbe: @unchecked Sendable {
            private let lock = NSLock()
            private var verified = false

            func read() -> Bool {
                lock.withLock { verified }
            }

            func publish() {
                lock.withLock { verified = true }
            }
        }

        private static let typedPackageProbe = TypedPackageProbe()

        static func prepareTypedSelectionLinkageOffMain() -> Bool {
            guard !Thread.isMainThread else { return false }
            #if os(iOS) && arch(arm64) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst) && canImport(OrotLiteRTVerifiedLinkage)
                guard LocalMedGemmaSignedRuntimeAttestation.hasTypedToolReceiverBindings else { return false }
                typedPackageProbe.publish()
                return true
            #else
                return false
            #endif
        }
    #endif

    /// A signed package is necessary, not sufficient; the choice handler
    /// separately verifies the prepared installed identity and the current scene.
    static var explicitSelectionLinkageVerified: Bool {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            typedPackageProbe.read()
        #else
            ordinaryLinkageVerified
        #endif
    }

    /// Runtime provenance cannot create a selection or authorize a request.
    static var ordinaryLinkageVerified: Bool {
        #if OROT_LITERT_SIGNED_ORDINARY_OWNER
            #if os(iOS) && arch(arm64) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst) && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION && canImport(OrotLiteRTVerifiedLinkage)
                LocalMedGemmaSignedRuntimeAttestation.matchesEmbeddedABI
            #else
                false
            #endif
        #else
            linkedVerifiedV2
        #endif
    }

    #if os(iOS) && canImport(OrotLiteRTVerifiedLinkage) && ((OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION))
        static func runVerifiedWorker(_ input: Input, isCurrent: @escaping @Sendable () -> Bool) async -> Outcome {
            guard ordinaryLinkageVerified, isCurrent()
            else { return .unavailable }
            return await Task.detached(priority: .userInitiated) { () -> Outcome in
                guard isCurrent() else { return .cancelled }
                let value = OrotRunVerifiedLocalMedGemmaPlainText(input.text, input.isMessageEnvelope, isCurrent)
                guard isCurrent() else { return .cancelled }
                guard let value, value.utf8.count <= 32 * 1024,
                      !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                else { return .unavailable }
                return .complete(value)
            }.value
        }
    #endif
}

#if os(iOS) && arch(arm64) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst) && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION && canImport(OrotLiteRTVerifiedLinkage)
    /// Reads only the enclosing signed bundle. It does not create a prepared model or owner,
    /// nor does it replace iOS code signature enforcement for the running process.
    enum LocalMedGemmaSignedRuntimeAttestation {
        private struct Receipt: Decodable {
            let schema: Int
            let profile: String
            let upstream: String
            let appBundleID: String
            let frameworkBundleID: String
            let imageSHA256: String
            let plistSHA256: String
        }

        /// App resources cannot be switched by model selection. Hash these bounded bytes once;
        /// existing selection, generation and cancellation checks remain separate.
        static let matchesEmbeddedABI = verify()

        /// Package evidence only. A typed profile can establish neither selection nor tool access.
        /// The enclosing iOS signature seals the receipt. Archive preflight separately checks
        /// the framework signature and certificate; the device loader must already own the image.
        static let hasTypedToolReceiverBindings: Bool = {
            #if OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
                verifyTypedProfile()
            #else
                false
            #endif
        }()

        #if OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
            private struct TypedReceipt: Decodable {
                let schema: Int
                let profile: String
                let upstream: String
                let appBundleID: String
                let frameworkBundleID: String
                let imageSHA256: String
                let plistSHA256: String
                let typedHeaderSHA256: String
                let typedProductAdmission: Bool?
            }

            private static func verifyTypedProfile() -> Bool {
                guard #available(iOS 17, *), let appID = Bundle.main.bundleIdentifier
                else { return false }
                let root = Bundle.main.bundleURL.resolvingSymlinksInPath()
                let marker = root.appendingPathComponent("OrotLLGuidanceSignedRuntime.json")
                let framework = root.appendingPathComponent("Frameworks/OrotLiteRTLM.framework")
                guard let receipt = try? JSONDecoder().decode(TypedReceipt.self, from: readReceipt(marker)),
                      receipt.schema == 2,
                      receipt.profile == "llguidance-cpu-typed-receiver-v2",
                      receipt.upstream == "5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83",
                      receipt.appBundleID == appID,
                      receipt.frameworkBundleID == "com.orot.validation.litertlm",
                      receipt.typedHeaderSHA256 == "3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b",
                      OrotLiteRTHasSignedLLGuidanceTypedReceiverBindings(),
                      let plist = sha256(framework.appendingPathComponent("Info.plist"), limit: 64 * 1024),
                      let image = sha256(framework.appendingPathComponent("OrotLiteRTLM"), limit: 64 * 1024 * 1024)
                else { return false }
                #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                    guard receipt.typedProductAdmission == true else { return false }
                #endif
                return receipt.plistSHA256 == plist && receipt.imageSHA256 == image
            }
        #endif

        private static func verify() -> Bool {
            guard #available(iOS 17, *),
                  OrotLiteRTHasLinkedEmbeddedSignedLLGuidanceABI(),
                  let appID = Bundle.main.bundleIdentifier else { return false }
            let root = Bundle.main.bundleURL.resolvingSymlinksInPath()
            let marker = root.appendingPathComponent("OrotLLGuidanceSignedRuntime.json")
            let framework = root.appendingPathComponent("Frameworks/OrotLiteRTLM.framework")
            guard let receipt = try? JSONDecoder().decode(Receipt.self, from: readReceipt(marker)),
                  receipt.schema == 1,
                  receipt.profile == "llguidance-cpu-verified-stop-v2",
                  receipt.upstream == "5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83",
                  receipt.appBundleID == appID,
                  receipt.frameworkBundleID == "com.orot.validation.litertlm",
                  let plist = sha256(framework.appendingPathComponent("Info.plist"), limit: 64 * 1024),
                  let image = sha256(framework.appendingPathComponent("OrotLiteRTLM"), limit: 64 * 1024 * 1024)
            else { return false }
            return receipt.plistSHA256 == plist && receipt.imageSHA256 == image
        }

        private static func boundedSize(_ url: URL, limit: Int) -> Int? {
            guard url.resolvingSymlinksInPath().path == url.path,
                  let metadata = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  metadata.isRegularFile == true,
                  let count = metadata.fileSize, count > 0, count <= limit else { return nil }
            return count
        }

        private static func readReceipt(_ url: URL) throws -> Data {
            guard let size = boundedSize(url, limit: 4 * 1024) else { throw CocoaError(.fileReadCorruptFile) }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            guard let bytes = try handle.read(upToCount: size + 1), bytes.count == size
            else { throw CocoaError(.fileReadCorruptFile) }
            return bytes
        }

        private static func sha256(_ url: URL, limit: Int) -> String? {
            guard let count = boundedSize(url, limit: limit), let file = try? FileHandle(forReadingFrom: url)
            else { return nil }
            defer { try? file.close() }
            do {
                var hash = SHA256()
                var remaining = count
                while remaining > 0 {
                    guard let chunk = try file.read(upToCount: min(remaining, 64 * 1024)),
                          !chunk.isEmpty else { return nil }
                    remaining -= chunk.count
                    hash.update(data: chunk)
                }
                guard try file.read(upToCount: 1)?.isEmpty != false else { return nil }
                return hash.finalize().map { String(format: "%02x", $0) }.joined()
            } catch {
                return nil
            }
        }
    }
#endif
