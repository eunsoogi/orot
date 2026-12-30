import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The runner splices shipping lifecycle members and compiles the real protected decoder.
@MainActor final class Host: ViewBase {
    var window: UIWindow?
    var onScreen = true
    var allowRead = true
    private var parked = false
    let view = ImageView()
    let viewer = ThumbnailViewerStub()
    var onPreviewState: (([String: Bool]) -> Void)?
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
    private func observeWindow(_: UIWindow) {}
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

func syntheticPDF() -> Data {
    let bytes = NSMutableData()
    var page = CGRect(x: 0, y: 0, width: 200, height: 320)
    let consumer = CGDataConsumer(data: bytes as CFMutableData)!
    let writer = CGContext(consumer: consumer, mediaBox: &page, nil)!
    writer.beginPDFPage(nil)
    writer.setFillColor(CGColor(gray: 0.4, alpha: 1))
    writer.fill(CGRect(x: 10, y: 15, width: 180, height: 100))
    writer.endPDFPage()
    writer.closePDF()
    return bytes as Data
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
        check("invalid-pdf", pdfDecoded == nil, "malformed PDF stays a file icon")

        let pdfBytes = syntheticPDF()
        let actualPDF = write(newID(), "pdf", pdfBytes)
        let viewer = MedicalDocumentPhotoThumbnail.readOriginal(
            root: root, sourceID: actualPDF.id, expectedHash: actualPDF.hash,
            current: { true }, protected: { _ in true },
        ) { bytes, format, file in
            MedicalDocumentViewerOriginal(bytes: bytes, fileExtension: format, file: file)
        }
        if case let .pdf(opened)? = viewer?.content {
            check("viewer-original", opened == pdfBytes, "exact retained PDF bytes")
        } else {
            check("viewer-original", false, "missing PDF")
        }
        let document = await shown(actualPDF)
        check("pdf-first-page", document.view.image != nil && document.view.contentMode == .scaleAspectFit,
              "first-page raster is displayed without cropping")
        let textFile = write(newID(), "txt", Data("Synthetic original text".utf8))
        let textTile = await shown(textFile)
        check("text-preview", textTile.view.image != nil, "native raster of UTF-8, not OCR")
        UIApplication.shared.isProtectedDataAvailable = false
        let noRead = write(newID(), "pdf", syntheticPDF())
        let locked = await shown(noRead)
        check("locked-first-read", locked.view.image == nil && reads(noRead.id) == 0, "no protected read starts")
        check("lock-keeps-preview", document.view.image != nil && reads(actualPDF.id) == 1, "already shown pixels stay")
        UIApplication.shared.isProtectedDataAvailable = true
        await roundTrip(locked)
        check("unlock-retries-read", locked.view.image != nil && reads(noRead.id) == 1, "fresh exact read after unlock")

        let samples = [("jpg", "jpg", synthetic(.jpeg, shade: 0.2)), ("png", "png", synthetic(.png, shade: 0.2)), galleryDocument()]
        for (name, ext, bytes) in samples {
            let file = write(newID(), ext, bytes)
            let host = await shown(file)
            check("\(name)-first-entry", host.view.image != nil && !host.view.isHidden && reads(file.id) == 1, "reads \(reads(file.id))")
            await roundTrip(host)
            check("\(name)-single-return", host.view.image != nil && reads(file.id) == 1, "reads \(reads(file.id))")
            for _ in 0 ..< 5 {
                await roundTrip(host)
            }
            check("\(name)-repeated-returns", host.view.image != nil && reads(file.id) == 1, "reads \(reads(file.id))")
        }
        await verifySceneThumbnailRegression(document, actualPDF)
        await verifyViewerRouteRetirement()
        verifyFrozenProjection()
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
        let deleted = write(newID(), "jpg", synthetic(.jpeg, shade: 0.5))
        let removed = await shown(deleted)
        removed.move(to: nil)
        try! FileManager.default.removeItem(at: root.appendingPathComponent("\(deleted.id).jpg"))
        await waitUntil { removed.view.image == nil }
        removed.move(to: screen)
        await settle(removed)
        check("deleted-file", removed.view.image == nil && reads(deleted.id) == 1, "reads \(reads(deleted.id))")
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
        let moved = write(newID(), "jpg", synthetic(.jpeg, shade: 0.8))
        let replaced = await shown(moved)
        replaced.move(to: nil)
        replaced.move(to: UIWindow())
        await settle(replaced)
        check("window-replaced", replaced.view.image == nil && reads(moved.id) == 1, "reads \(reads(moved.id))")
        let rebound = write(newID(), "jpg", synthetic(.jpeg, shade: 0.1))
        let folder = await shown(rebound)
        folder.move(to: nil)
        try! FileManager.default.moveItem(at: root, to: root.appendingPathExtension("old"))
        try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        _ = write(rebound.id, "jpg", synthetic(.jpeg, shade: 0.95))
        await waitUntil { folder.view.image == nil }
        folder.move(to: screen)
        await settle(folder)
        check("folder-replaced", folder.view.image == nil && reads(rebound.id) == 1, "reads \(reads(rebound.id))")

        print("thumbnail return host failures", failures.count)
        exit(failures.isEmpty ? 0 : 1)
    }
}
