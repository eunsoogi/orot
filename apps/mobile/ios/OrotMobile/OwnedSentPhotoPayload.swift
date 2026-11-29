import Darwin
import Foundation

func readVerifiedOwnedSentPhotoPayload(
    _ url: URL, headerLength: Int, maximumImageBytes: Int,
    verify: () throws -> Void, allowed: () -> Bool,
) throws -> Data {
    try verify()
    guard allowed() else { throw OwnedSentPhotoFiles.Failure.denied }
    let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    guard descriptor >= 0 else { throw OwnedSentPhotoFiles.Failure.unavailable }
    let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    defer { try? handle.close() }
    let limit = headerLength + maximumImageBytes
    var opened = stat()
    guard fstat(descriptor, &opened) == 0, (opened.st_mode & S_IFMT) == S_IFREG,
          opened.st_nlink == 1, opened.st_size > headerLength, opened.st_size <= limit,
          let payload = try handle.read(upToCount: limit + 1), payload.count == opened.st_size
    else { throw OwnedSentPhotoFiles.Failure.invalid }
    try verify()
    var current = stat()
    guard lstat(url.path, &current) == 0, current.st_dev == opened.st_dev,
          current.st_ino == opened.st_ino, current.st_size == opened.st_size,
          allowed()
    else { throw OwnedSentPhotoFiles.Failure.denied }
    return payload
}

func validOwnedSentPhotoReply(_ reply: String) -> Bool {
    let prefix = "photo-reply:"
    return reply.utf8.count == 44 && reply.hasPrefix(prefix)
        && reply.utf8.dropFirst(prefix.utf8.count).allSatisfy { (48 ... 57).contains($0) || (97 ... 102).contains($0) }
}
