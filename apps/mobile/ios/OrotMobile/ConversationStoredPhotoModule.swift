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

    func save(reply: String, session: String, images: [String], current: () -> Bool) throws {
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
        guard current(), renameatx_np(AT_FDCWD, temporary.path, AT_FDCWD, url.path, UInt32(RENAME_EXCL)) == 0
        else { throw Failure.unavailable }
        guard MedicalDocumentPhotoThumbnail.hasDeviceProtection(url), current() else {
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

    func discard(_ reply: String) throws {
        try files.discard(Self.identifier(reply))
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
    private static let worker = DispatchQueue(label: "orot.conversation-stored-photos", qos: .utility)

    private final class Protection: @unchecked Sendable {
        private let lock = NSLock()
        private var live = true
        func isCurrent() -> Bool {
            lock.withLock { live }
        }

        func retire() {
            lock.withLock { live = false }
        }
    }

    @objc static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(save:session:images:resolver:rejecter:)
    func save(_ reply: String, session: String, images: [String],
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock)
    {
        perform(resolve) { files, current in
            try files.save(reply: reply, session: session, images: images, current: current)
            return true
        }
    }

    @objc(read:session:resolver:rejecter:)
    func read(_ reply: String, session: String,
              resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock)
    {
        perform(resolve) { files, current in try files.read(reply: reply, session: session, current: current) }
    }

    @objc(discard:resolver:rejecter:)
    func discard(_ reply: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        perform(resolve) { files, current in
            guard current() else { return nil }
            try files.discard(reply)
            return true
        }
    }

    @objc(reconcile:resolver:rejecter:)
    func reconcile(_ replies: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        perform(resolve) { files, current in
            guard current() else { return nil }
            try files.reconcile(replies)
            return true
        }
    }

    private func perform(
        _ resolve: @escaping RCTPromiseResolveBlock,
        work: @escaping (ConversationStoredPhotoFiles, () -> Bool) throws -> Any?,
    ) {
        DispatchQueue.main.async {
            let app = UIApplication.shared
            guard app.applicationState == .active, app.isProtectedDataAvailable else { resolve(nil); return }
            let protection = Protection()
            let center = NotificationCenter.default
            let losses = [UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification]
            let tokens = losses.map { event in
                center.addObserver(forName: event, object: nil, queue: nil) { _ in protection.retire() }
            }
            Self.worker.async {
                let result = try? work(.local(), protection.isCurrent)
                DispatchQueue.main.async {
                    tokens.forEach(center.removeObserver)
                    guard protection.isCurrent(), app.applicationState == .active,
                          app.isProtectedDataAvailable else { resolve(nil); return }
                    resolve(result)
                }
            }
        }
    }
}
