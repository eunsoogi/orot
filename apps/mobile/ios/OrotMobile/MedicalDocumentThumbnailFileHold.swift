import Darwin
import Foundation

/// Only native visible presentation holds this descriptor; never a path/URI
/// bridge receipt. File mutation permanently retires the exact read, even if
/// another original is restored at the same name before React learns of it.
final class MedicalDocumentThumbnailFileHold: @unchecked Sendable {
    // At most eight reads may queue and the grid admits a bounded viewport.
    // This separate native backstop also covers a misconfigured caller.
    private static let slots = DispatchSemaphore(value: 24)
    private static let worker = DispatchQueue(label: "orot.medical-thumbnail-file-retirement")
    private let watch: DispatchSourceFileSystemObject
    private let parentWatch: DispatchSourceFileSystemObject?
    private let verify: @Sendable () -> Bool
    private let lock = NSLock()
    private var unmodified = true
    private var onRetired: (@Sendable () -> Void)?

    init?(
        descriptor: Int32, parent: Int32? = nil, verify: @escaping @Sendable () -> Bool,
    ) {
        guard Self.slots.wait(timeout: .now()) == .success else { return nil }
        let retained = dup(descriptor)
        guard retained != -1 else { Self.slots.signal(); return nil }
        let retainedParent = parent.map { dup($0) }
        if retainedParent == -1 {
            _ = close(retained)
            Self.slots.signal()
            return nil
        }
        self.verify = verify
        let watch = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: retained,
            eventMask: [.delete, .write, .extend, .attrib, .link, .rename, .revoke],
            queue: Self.worker,
        )
        self.watch = watch
        parentWatch = retainedParent.map {
            DispatchSource.makeFileSystemObjectSource(
                fileDescriptor: $0,
                eventMask: [.delete, .write, .rename, .revoke],
                queue: Self.worker,
            )
        }
        if let parentWatch, let retainedParent {
            parentWatch.setCancelHandler { _ = close(retainedParent) }
            parentWatch.setEventHandler { [weak self] in
                guard let self, let events = self.parentWatch?.data else { return }
                // A sibling mutation leaves this original alone. Retiring the
                // compartment or invalidating its exact path cannot be undone.
                if !events.intersection([.delete, .rename, .revoke]).isEmpty || !self.verify() {
                    self.retire()
                }
            }
            parentWatch.resume()
        }
        watch.setCancelHandler {
            _ = close(retained)
            Self.slots.signal()
        }
        watch.setEventHandler { [weak self] in self?.retire() }
        watch.resume()
    }

    deinit {
        parentWatch?.cancel()
        watch.cancel()
    }

    func current() -> Bool {
        // Check the actual named file too, closing the scheduling gap before
        // delivery of a queued vnode event to this exact watch.
        guard lock.withLock({ unmodified }), verify() else { return false }
        return lock.withLock { unmodified }
    }

    func observeRetirement(_ callback: @escaping @Sendable () -> Void) {
        let installed = lock.withLock {
            guard unmodified else { return false }
            onRetired = callback
            return true
        }
        if !installed {
            callback()
        }
    }

    private func retire() {
        let callback = lock.withLock {
            unmodified = false
            defer { onRetired = nil }
            return onRetired
        }
        callback?()
    }
}
