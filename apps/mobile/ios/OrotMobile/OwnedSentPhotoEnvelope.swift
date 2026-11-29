import CryptoKit
import Foundation

/// V2 authenticates the exact completed reply, opaque file identity and JPEG.
enum OwnedSentPhotoEnvelope {
    typealias Authentication = ConversationPhotoDeviceSeal.Authentication
    struct Seal {
        let sign: (Data) -> Data?
        let verifies: (Data, Data) -> Bool

        @MainActor init(_ authentication: Authentication) {
            sign = { authentication.authenticate($0) }
            verifies = { authentication.verifies($0, record: $1) }
        }

        private init(sign: @escaping (Data) -> Data?, verifies: @escaping (Data, Data) -> Bool) {
            self.sign = sign
            self.verifies = verifies
        }

        func scoped(to manifest: Data) -> Self {
            Seal(sign: { original in sign(manifest + original) },
                 verifies: { tag, original in verifies(tag, manifest + original) })
        }

        static func workerFixed(_ records: [WorkerTag], current: @escaping () -> Bool) -> Self {
            func tag(_ record: Data) -> Data? {
                guard current() else { return nil }
                let digest = SHA256.hash(data: record)
                let found = records.first { $0.digest == digest }?.tag
                return current() ? found : nil
            }
            return Seal(sign: tag, verifies: { supplied, record in tag(record) == supplied })
        }
    }

    private static let version: [UInt8] = [0x4F, 0x52, 0x50]
    private static let identityLength = 44 + 36
    private static let tagLength = 32
    static let headerLength = 4 + identityLength + tagLength

    struct WorkerTag: Sendable {
        fileprivate let digest: SHA256.Digest
        fileprivate let tag: Data
    }

    @MainActor
    static func prepareWorkerTag(jpeg: Data, reply: String, file: UUID, seal: Seal) -> WorkerTag? {
        var record = identity(reply: reply, file: file, enrolled: true)
        record.append(jpeg)
        guard let tag = seal.sign(record), tag.count == tagLength else { return nil }
        return WorkerTag(digest: SHA256.hash(data: record), tag: tag)
    }

    static func encode(jpeg: Data, reply: String, file: UUID, seal: Seal?) throws -> Data {
        var record = identity(reply: reply, file: file, enrolled: seal != nil)
        record.append(jpeg)
        let tag = seal?.sign(record) ?? (seal == nil ? Data(SHA256.hash(data: jpeg)) : nil)
        guard let tag, tag.count == tagLength else { throw OwnedSentPhotoFiles.Failure.denied }
        var payload = Data(record.prefix(4 + identityLength))
        payload.append(tag)
        payload.append(jpeg)
        return payload
    }

    static func decode(_ payload: Data, reply: String, file: UUID, seal: Seal?) throws -> Data {
        let expected = identity(reply: reply, file: file, enrolled: seal != nil)
        guard payload.count > headerLength, payload.prefix(expected.count) == expected
        else { throw OwnedSentPhotoFiles.Failure.invalid }
        let jpeg = Data(payload.dropFirst(headerLength))
        let tag = Data(payload.dropFirst(expected.count).prefix(tagLength))
        if let seal {
            var record = expected
            record.append(jpeg)
            guard seal.verifies(tag, record) else { throw OwnedSentPhotoFiles.Failure.invalid }
        } else {
            guard tag == Data(SHA256.hash(data: jpeg)) else { throw OwnedSentPhotoFiles.Failure.invalid }
        }
        return jpeg
    }

    private static func identity(reply: String, file: UUID, enrolled: Bool) -> Data {
        var result = Data(version + [enrolled ? 2 : 1])
        result.append(contentsOf: reply.utf8)
        result.append(contentsOf: file.uuidString.lowercased().utf8)
        return result
    }
}
