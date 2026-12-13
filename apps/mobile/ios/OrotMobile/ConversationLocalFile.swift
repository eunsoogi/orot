import Darwin
import Foundation

/// Consume the URL directly from an open-in-place selection, never from JS.
/// Call off the main thread. The owner check must be safe on the reading queue.
final class ConversationLocalFile: ConversationFileScope {
    typealias Failure = ConversationFileValidation.Failure

    let url: URL
    let current: () -> Bool

    private var original: stat?

    init(url: URL, current: @escaping () -> Bool) {
        self.url = url
        self.current = current
    }

    func selectedSize() throws -> Int {
        let info = try Self.localMetadata(url)
        original = info
        return Int(info.st_size)
    }

    func isCurrent() -> Bool {
        current()
    }

    func begin() -> Bool {
        url.isFileURL && url.startAccessingSecurityScopedResource()
    }

    func end() {
        url.stopAccessingSecurityScopedResource()
    }

    func readPrefix(upTo byteCount: Int) throws -> Data {
        guard let before = original, before.st_size == byteCount - 1, current() else { throw Failure.unavailable }
        var error: NSError?
        var result: Data?
        NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &error) { item in
            guard current(), item == url else { return }
            result = try? Self.readLocal(item, matching: before, upTo: byteCount)
        }
        guard error == nil, let result else { throw Failure.unavailable }
        return result
    }

    static func localMetadata(_ url: URL) throws -> stat {
        var info = stat()
        guard url.isFileURL, url.host?.isEmpty != false,
              url.withUnsafeFileSystemRepresentation({ lstat($0, &info) }) == 0,
              info.st_mode & S_IFMT == S_IFREG, info.st_flags & UInt32(SF_DATALESS) == 0,
              info.st_nlink == 1,
              let values = try? url.resourceValues(forKeys: [.volumeIsLocalKey]),
              values.volumeIsLocal == true, !FileManager.default.isUbiquitousItem(at: url)
        else { throw Failure.unavailable }
        return info
    }

    private static func matches(_ info: stat, _ original: stat) -> Bool {
        info.st_dev == original.st_dev && info.st_ino == original.st_ino &&
            info.st_size == original.st_size && info.st_flags & UInt32(SF_DATALESS) == 0 &&
            info.st_ctimespec.tv_sec == original.st_ctimespec.tv_sec &&
            info.st_ctimespec.tv_nsec == original.st_ctimespec.tv_nsec
    }

    static func readLocal(_ url: URL, matching original: stat, upTo limit: Int) throws -> Data {
        guard limit > 1, original.st_size == limit - 1,
              try matches(localMetadata(url), original) else { throw Failure.unavailable }
        let fd = url.withUnsafeFileSystemRepresentation { path -> Int32 in
            guard let path else { return -1 }
            return Darwin.open(path, O_RDONLY | O_NOFOLLOW_ANY | O_NONBLOCK)
        }
        guard fd >= 0 else { throw Failure.unavailable }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, matches(info, original),
              let data = try file.read(upToCount: limit),
              fstat(fd, &info) == 0, matches(info, original)
        else { throw Failure.unavailable }
        return data
    }
}
