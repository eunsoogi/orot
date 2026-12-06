import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Host for the shipping MedicalDocumentThumbnailView lifecycle. The runner
/// splices the real Source, source, didMoveToWindow, retire and evaluate members
/// into Host and compiles the real decoder, the file hold and
/// MedicalDocumentThumbnailReturnHostDoubles.swift beside them.
/// Synthetic JPG, PNG and PDF originals only. The view lifecycle is format
/// agnostic; HEVC decoding is not available on every host, so HEIC is not used.
@MainActor final class Host: ViewBase {
    var window: UIWindow?
    var onScreen = true
    var allowRead = true
    private var parked = false
    let view = ImageView()
    private var selected: Source?
    private var retiredThrough: UInt64 = 0
    private weak var owningWindow: UIWindow?
    private var attachedBefore = false
    private var scrollObservers: [NSKeyValueObservation] = []
    private var subscriptions: [NSObjectProtocol] = []
    private(set) var work: Task<Void, Never>?
    private var demand: MedicalDocumentThumbnailReadPort.Fence?
    private var attempted = false
    private var displayed: MedicalDocumentThumbnailFileHold?
    private func observeWindow() {}
    private func observeViewport() {}
    private func visible() -> Bool {
        window != nil && onScreen
    }

    func move(to next: UIWindow?) {
        window = next; didMoveToWindow()
    }
    // @@ shipping members @@
}

struct Original { let id: String; let ext: String; var hash: String }
@MainActor var failures: [String] = []
@MainActor var revision: UInt64 = 1000
@MainActor let screen = UIWindow()

func synthetic(_ type: UTType, shade: CGFloat) -> Data {
    let context = CGContext(
        data: nil, width: 64, height: 48, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
    )!
    context.setFillColor(CGColor(red: shade, green: 0.4, blue: 1 - shade, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 64, height: 48))
    let output = NSMutableData()
    let destination = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    guard CGImageDestinationFinalize(destination) else { fatalError("encode \(type)") }
    return output as Data
}

@MainActor func write(_ id: String, _ ext: String, _ bytes: Data) -> Original {
    let url = MedicalDocumentThumbnailReadPort.root.appendingPathComponent("\(id).\(ext)")
    try! bytes.write(to: url)
    return Original(id: id, ext: ext, hash: MedicalDocumentFileStore.contentHash(bytes))
}

func newID() -> String {
    UUID().uuidString.lowercased()
}

@MainActor func check(_ scenario: String, _ condition: Bool, _ detail: String) {
    print(scenario, condition ? "ok" : "FAIL", detail)
    if !condition {
        failures.append(scenario)
    }
}

@MainActor func select(_ host: Host, _ file: Original, owner: UInt64? = nil) -> UInt64 {
    let owner = owner ?? { revision += 1; return revision }()
    host.source = ["sourceId": file.id, "expectedContentHash": file.hash, "ownerRevision": String(owner)]
    return owner
}

@MainActor func settle(_ host: Host) async {
    for _ in 0 ..< 20 {
        if let work = host.work {
            await work.value
        }
        await Task.yield()
    }
}

@MainActor func waitUntil(_ condition: () -> Bool) async {
    for _ in 0 ..< 300 where !condition() {
        try? await Task.sleep(nanoseconds: 10_000_000)
    }
}

@MainActor func shown(_ file: Original) async -> Host {
    let host = Host()
    _ = select(host, file)
    host.move(to: screen)
    await settle(host)
    return host
}

@MainActor func reads(_ id: String) -> Int {
    MedicalDocumentThumbnailReadPort.reads.filter { $0 == id }.count
}

@MainActor func roundTrip(_ host: Host) async {
    host.move(to: nil)
    await settle(host)
    host.move(to: screen)
    await settle(host)
}

@main struct Probe {
    @MainActor static func main() async {
        let root = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("originals")
        try? FileManager.default.removeItem(at: root)
        try? FileManager.default.removeItem(at: root.appendingPathExtension("old"))
        try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        MedicalDocumentThumbnailReadPort.root = root
        let pdf = write(newID(), "pdf", Data("%PDF-1.4\n%synthetic\n%%EOF\n".utf8))
        let pdfDecoded = MedicalDocumentPhotoThumbnail.decode(
            root: root, sourceID: pdf.id, expectedHash: pdf.hash, current: { true }, protected: { _ in true },
        )
        check("pdf-baseline", pdfDecoded == nil, "pdf stays a file icon")

        for (ext, type) in [("jpg", UTType.jpeg), ("png", UTType.png)] {
            let file = write(newID(), ext, synthetic(type, shade: 0.2))
            let host = await shown(file)
            check("\(ext)-first-entry", host.view.image != nil && reads(file.id) == 1, "reads \(reads(file.id))")
            await roundTrip(host)
            check("\(ext)-single-return", host.view.image != nil && reads(file.id) == 1, "reads \(reads(file.id))")
            for _ in 0 ..< 5 {
                await roundTrip(host)
            }
            check("\(ext)-repeated-returns", host.view.image != nil && reads(file.id) == 1, "reads \(reads(file.id))")
        }

        // Back before the first read finishes: that read stops, the same row reads again.
        let pending = write(newID(), "jpg", synthetic(.jpeg, shade: 0.3))
        MedicalDocumentThumbnailReadPort.hold = true
        let early = Host()
        _ = select(early, pending)
        early.move(to: screen)
        await waitUntil { MedicalDocumentThumbnailReadPort.waiting != nil }
        early.move(to: nil)
        MedicalDocumentThumbnailReadPort.hold = false
        MedicalDocumentThumbnailReadPort.waiting?.resume()
        MedicalDocumentThumbnailReadPort.waiting = nil
        await settle(early)
        early.move(to: screen)
        await settle(early)
        check("pending-read-return", early.view.image != nil && reads(pending.id) == 2, "reads \(reads(pending.id))")

        // A changed original retires the shown owner; only a new row identity repaints it.
        var changed = write(newID(), "jpg", synthetic(.jpeg, shade: 0.4))
        let edited = await shown(changed)
        edited.move(to: nil)
        changed = write(changed.id, "jpg", synthetic(.jpeg, shade: 0.9))
        await waitUntil { edited.view.image == nil }
        edited.move(to: screen)
        await settle(edited)
        check("changed-file-retires", edited.view.image == nil && reads(changed.id) == 1, "reads \(reads(changed.id))")
        _ = select(edited, changed)
        await settle(edited)
        check("changed-file-refreshes", edited.view.image != nil && reads(changed.id) == 2, "reads \(reads(changed.id))")

        // A deleted original never returns, even with the same owner.
        let deleted = write(newID(), "jpg", synthetic(.jpeg, shade: 0.5))
        let removed = await shown(deleted)
        removed.move(to: nil)
        try! FileManager.default.removeItem(at: root.appendingPathComponent("\(deleted.id).jpg"))
        await waitUntil { removed.view.image == nil }
        removed.move(to: screen)
        await settle(removed)
        check("deleted-file", removed.view.image == nil && reads(deleted.id) == 1, "reads \(reads(deleted.id))")

        // An owner switch replaces the row; the previous owner cannot be revived.
        let previous = write(newID(), "jpg", synthetic(.jpeg, shade: 0.6))
        let next = write(newID(), "png", synthetic(.png, shade: 0.7))
        let switched = Host()
        let oldOwner = select(switched, previous)
        switched.move(to: screen)
        await settle(switched)
        switched.move(to: nil)
        _ = select(switched, next)
        let cleared = switched.view.image == nil
        switched.move(to: screen)
        await settle(switched)
        check(
            "owner-switch", cleared && switched.view.image != nil && reads(next.id) == 1 && reads(previous.id) == 1,
            "old \(reads(previous.id)) new \(reads(next.id))",
        )
        _ = select(switched, previous, owner: oldOwner)
        await settle(switched)
        check("owner-switch-stale", switched.view.image == nil && reads(previous.id) == 1, "reads \(reads(previous.id))")

        // A different window is a replacement, not a return.
        let moved = write(newID(), "jpg", synthetic(.jpeg, shade: 0.8))
        let replaced = await shown(moved)
        replaced.move(to: nil)
        replaced.move(to: UIWindow())
        await settle(replaced)
        check("window-replaced", replaced.view.image == nil && reads(moved.id) == 1, "reads \(reads(moved.id))")

        // A whole original folder replaced at the same path while the detail
        // is open: the file watch sees nothing, so Back must re-prove the file.
        let rebound = write(newID(), "jpg", synthetic(.jpeg, shade: 0.1))
        let folder = await shown(rebound)
        folder.move(to: nil)
        try! FileManager.default.moveItem(at: root, to: root.appendingPathExtension("old"))
        try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        _ = write(rebound.id, "jpg", synthetic(.jpeg, shade: 0.95))
        folder.move(to: screen)
        await settle(folder)
        check("folder-replaced", folder.view.image == nil && reads(rebound.id) == 1, "reads \(reads(rebound.id))")

        print("thumbnail return host failures", failures.count)
        exit(failures.isEmpty ? 0 : 1)
    }
}
