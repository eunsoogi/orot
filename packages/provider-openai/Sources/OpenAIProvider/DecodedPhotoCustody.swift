import Darwin
import Foundation

/// Exclusive process-local copy of the accepted normalized JPEGs. The copy is
/// erased on retirement or after the one synchronous trusted writer borrow.
/// The separately protected writer, not this type, owns all file and SQL policy.
public final class DecodedPhotoCustody: @unchecked Sendable {
    private final class Image {
        let bytes: UnsafeMutableRawBufferPointer

        init(_ data: Data) {
            bytes = .allocate(byteCount: data.count, alignment: 1)
            data.copyBytes(to: bytes)
        }

        deinit {
            if let base = bytes.baseAddress {
                _ = memset_s(base, bytes.count, 0, bytes.count)
            }
            bytes.deallocate()
        }
    }

    /// The buffers are valid only for this synchronous call. The trusted
    /// worker must not escape them and must reprove its authority at commit.
    public typealias Writer = @Sendable (
        OwnedPhotoAcceptedSourceBinding.ByteIdentity, [UnsafeRawBufferPointer], @escaping @Sendable () -> Bool,
    ) -> Void

    public typealias Prepare = (
        OwnedPhotoAcceptedSourceBinding.ByteIdentity, [UnsafeRawBufferPointer], @escaping @Sendable () -> Bool,
    ) -> Writer?

    public struct PreparedWrite: Sendable {
        fileprivate let owner: DecodedPhotoCustody
        fileprivate let identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity
        fileprivate let plan: UUID
        fileprivate let writer: Writer

        public func perform() {
            owner.write(identity, plan: plan, to: writer)
        }
    }

    private let lock = NSLock()
    public let expires: UInt64
    private let original: UUID
    private var images: [Image]?
    private var planned: UUID?
    private var submitted = false
    private var retired = false

    init(_ images: [Data], identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity, expires: UInt64) {
        original = identity.original
        self.expires = expires
        self.images = images.map(Image.init)
    }

    /// CPU-only bounded preparation. An already authorized native caller returns
    /// a pre-signed worker plan, never a closure carrying temporary borrowed bytes.
    public func prepareOnce(
        _ identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        using prepare: Prepare,
    ) -> PreparedWrite? {
        dispatchPrecondition(condition: .onQueue(.main))
        let plan = UUID()
        let owned: [Image]? = lock.withLock {
            guard identity.original == original, !retired, !submitted, planned == nil, let owned = images,
                  DispatchTime.now().uptimeNanoseconds < expires
            else { return nil }
            planned = plan
            return owned
        }
        guard let owned else { return nil }
        let writer = prepare(identity, owned.map { UnsafeRawBufferPointer($0.bytes) }, { self.current() })
        withExtendedLifetime(owned) {}
        guard let writer, current() else { retire(); return nil }
        return PreparedWrite(owner: self, identity: identity, plan: plan, writer: writer)
    }

    /// Native owner sets the monotonic deadline; it cannot be extended by a
    /// late provider completion or by re-enrolling the same user selection.
    public func writeOnce(
        _ identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        to writer: Writer,
    ) {
        write(identity, plan: nil, to: writer)
    }

    private func write(
        _ identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        plan: UUID?,
        to writer: Writer,
    ) {
        let owned: [Image]? = lock.withLock {
            guard identity.original == original, !retired, !submitted, planned == plan, let owned = images,
                  DispatchTime.now().uptimeNanoseconds < expires
            else { return nil }
            submitted = true
            images = nil
            return owned
        }
        guard let owned else { return }
        guard current() else { retire(); return }
        defer { retire() }
        // A concurrent retirement flips the fence immediately but does not
        // erase memory during the synchronous borrow; defer frees it on exit.
        writer(identity, owned.map { UnsafeRawBufferPointer($0.bytes) }, { self.current() })
        withExtendedLifetime(owned) {}
    }

    public func retire() {
        lock.withLock {
            retired = true
            images = nil
        }
    }

    private func current() -> Bool {
        lock.withLock { !retired && DispatchTime.now().uptimeNanoseconds < expires }
    }
}
