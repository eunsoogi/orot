import Darwin
import Foundation
import React
import UIKit

/// One ordered bundle per committed direct reply, in a dedicated excluded compartment.
struct ConversationStoredPhotoFiles {
    private struct Bundle: Codable {
        let reply: String
        let session: String
        let images: [String]
    }

    enum Failure: Error { case unavailable, invalid }
    private static let maxBytes = 4 * 1024 * 1024
    private static let maxFile = 6 * 1024 * 1024
    private let files: MedicalDocumentFileStore

    init(root: URL) {
        files = MedicalDocumentFileStore(rootDirectory: root)
    }

    static func local() throws -> Self {
        let parent = try MedicalDocumentFileStore().originalDirectoryLocation().deletingLastPathComponent()
        return Self(root: parent.appendingPathComponent("ConversationSentPhotos", isDirectory: true))
    }

    private static func identifier(_ reply: String) throws -> String {
        let suffix = reply.utf8.dropFirst(12)
        guard reply.hasPrefix("photo-reply:"), suffix.count == 32,
              suffix.allSatisfy({ (48 ... 57).contains($0) || (97 ... 102).contains($0) }) else { throw Failure.invalid }
        let hex = Array(suffix)
        return [[0, 8], [8, 12], [12, 16], [16, 20], [20, 32]]
            .map { String(decoding: hex[$0[0] ..< $0[1]], as: UTF8.self) }.joined(separator: "-")
    }

    private static func valid(_ bundle: Bundle) -> Bool {
        guard (1 ... 512).contains(bundle.session.utf8.count), !bundle.session.contains("\0"),
              (1 ... 3).contains(bundle.images.count) else { return false }
        var total = 0
        for image in bundle.images {
            guard image.utf8.count <= (maxBytes + 2) / 3 * 4, let bytes = Data(base64Encoded: image),
                  bytes.prefix(2).elementsEqual([255, 216]), bytes.suffix(2).elementsEqual([255, 217])
            else { return false }
            total += bytes.count
            if total > maxBytes {
                return false
            }
        }
        return true
    }

    func save(
        reply: String, session: String, images: [String], current: () -> Bool,
        publish: (() -> Bool) -> Bool = { $0() },
    ) throws {
        let id = try Self.identifier(reply)
        let bundle = Bundle(reply: reply, session: session, images: images)
        guard current(), Self.valid(bundle) else { throw Failure.invalid }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let data = try encoder.encode(bundle)
        guard data.count <= Self.maxFile else { throw Failure.invalid }
        let root = try files.directory()
        let url = root.appendingPathComponent(id).appendingPathExtension("txt")
        let temporary = root.appendingPathComponent(MedicalDocumentFileStore.recoveryPrefix + UUID().uuidString)
        guard current() else { throw Failure.unavailable }
        let fd = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, S_IRUSR | S_IWUSR)
        guard fd >= 0 else { throw Failure.unavailable }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer {
            try? handle.close()
            try? files.fileManager.removeItem(at: temporary)
        }
        // Protect before writing, then publish the complete bundle without replacing an older file.
        try files.protect(temporary)
        guard current() else { throw Failure.unavailable }
        try handle.write(contentsOf: data)
        try handle.synchronize()
        guard current(), publish({
            renameatx_np(AT_FDCWD, temporary.path, AT_FDCWD, url.path, UInt32(RENAME_EXCL)) == 0
        }) else { throw Failure.unavailable }
        guard MedicalDocumentPhotoThumbnail.hasDeviceProtection(url) else {
            try? files.discard(id)
            throw Failure.unavailable
        }
    }

    func read(reply: String, session: String, current: () -> Bool) throws -> [String]? {
        let id = try Self.identifier(reply)
        let root = try files.originalDirectoryLocation()
        let url = root.appendingPathComponent(id).appendingPathExtension("txt")
        guard current(), MedicalDocumentPhotoThumbnail.hasDeviceProtection(root),
              MedicalDocumentPhotoThumbnail.hasDeviceProtection(url) else { return nil }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var opened = stat(), visible = stat()
        guard fstat(fd, &opened) == 0, (opened.st_mode & S_IFMT) == S_IFREG, opened.st_nlink == 1,
              opened.st_size > 0, opened.st_size <= Self.maxFile, current(),
              let bytes = try handle.read(upToCount: Self.maxFile + 1), bytes.count == opened.st_size,
              lstat(url.path, &visible) == 0, visible.st_dev == opened.st_dev, visible.st_ino == opened.st_ino,
              MedicalDocumentPhotoThumbnail.hasDeviceProtection(url),
              let bundle = try? JSONDecoder().decode(Bundle.self, from: bytes), bundle.reply == reply,
              bundle.session == session, Self.valid(bundle), current()
        else { return nil }
        return bundle.images
    }

    func reconcile(_ replies: [String]) throws {
        let root = try files.originalDirectoryLocation()
        var marker = stat()
        if lstat(root.path, &marker) != 0, errno == ENOENT {
            return
        }
        try files.reconcile(sourceIDs: replies.map(Self.identifier))
    }
}

@objc(ConversationStoredPhotoModule)
final class ConversationStoredPhotoModule: NSObject {
    static let worker = DispatchQueue(label: "orot.conversation-stored-photos", qos: .utility)
    @objc weak var moduleRegistry: RCTModuleRegistry?

    private struct Reply {
        let id: String
        let session: String
        let version: Int
    }

    private struct Publication {
        let reply: Reply
        let lease: ConversationShortLeaseWitness?
        let store: OrotCanonicalEncounterStore
    }

    final class Protection: @unchecked Sendable {
        private let lock = NSLock()
        private var live = true
        func isCurrent() -> Bool {
            lock.withLock { live }
        }

        func retire() {
            lock.withLock { live = false }
        }

        func publishWhileCurrent(_ publish: () -> Bool) -> Bool {
            lock.withLock { live && publish() }
        }
    }

    @objc static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(save:session:version:images:resolver:rejecter:)
    func save(_ reply: String, session: String, version: Int, images: [String],
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock)
    {
        perform(resolve, saving: Reply(id: reply, session: session, version: version)) { files, current, publish in
            try files.save(reply: reply, session: session, images: images, current: current, publish: publish)
            return true
        }
    }

    @objc(read:session:resolver:rejecter:)
    func read(_ reply: String, session: String,
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock)
    {
        // A display read checks only the real file; app phase and protected-data
        // state do not refuse or discard it. A real file read failure stays nil.
        Self.worker.async {
            let result = try? ConversationStoredPhotoFiles.local().read(reply: reply, session: session) { true }
            DispatchQueue.main.async { resolve(result ?? nil) }
        }
    }

    @objc(reconcile:resolver:rejecter:)
    func reconcile(_ replies: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        perform(resolve) { files, current, _ in
            guard current() else { return nil }
            try files.reconcile(replies)
            return true
        }
    }

    private func perform(
        _ resolve: @escaping RCTPromiseResolveBlock, saving: Reply? = nil,
        work: @escaping (ConversationStoredPhotoFiles, () -> Bool, (() -> Bool) -> Bool) throws -> Any?,
    ) {
        DispatchQueue.main.async {
            let app = UIApplication.shared
            let publication = saving.flatMap(self.photoPublication)
            let background = publication?.lease != nil
            guard saving == nil || publication != nil,
                  app.applicationState == .active || background, app.isProtectedDataAvailable
            else { resolve(nil); return }
            let protection = Protection()
            let center = NotificationCenter.default
            var losses = [UIApplication.protectedDataWillBecomeUnavailableNotification]
            if !background {
                losses.append(UIApplication.willResignActiveNotification)
            }
            let tokens = losses.map { event in
                center.addObserver(forName: event, object: nil, queue: nil) { _ in protection.retire() }
            }
            Self.worker.async {
                let result = try? work(.local(), {
                    protection.isCurrent() && (publication?.lease?.isCurrent() ?? true)
                }, { publish in
                    guard let publication else { return protection.publishWhileCurrent(publish) }
                    // Hold only the atomic rename under reply, lease and data protection fences.
                    return publication.store.withStoredPhotoReply(
                        reply: publication.reply.id, session: publication.reply.session, version: publication.reply.version,
                    ) {
                        if let lease = publication.lease {
                            return lease.publishWhileCurrent { protection.publishWhileCurrent(publish) }
                        }
                        return protection.publishWhileCurrent(publish)
                    }
                })
                DispatchQueue.main.async {
                    tokens.forEach(center.removeObserver)
                    guard protection.isCurrent(), app.isProtectedDataAvailable,
                          publication?.lease?.isCurrent() ?? (app.applicationState == .active)
                    else { resolve(nil); return }
                    resolve(result)
                }
            }
        }
    }

    @MainActor private func photoPublication(_ reply: Reply) -> Publication? {
        guard let moduleRegistry, let store = OrotCanonicalEncounterStore(moduleRegistry: moduleRegistry)
        else { return nil }
        let execution = moduleRegistry.module(
            forName: "ConversationExecutionModule", lazilyLoadIfNecessary: false,
        ) as? ConversationExecutionModule
        let lease = execution?.photoReplyShortLeaseWitness(reply.id)
        return Publication(reply: reply, lease: lease?.isCurrent() == true ? lease : nil, store: store)
    }
}
