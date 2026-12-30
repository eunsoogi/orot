import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

// UIKit, file store and read port doubles for
// MedicalDocumentThumbnailReturnHostRegression.swift. The read port double
// decodes with the real MedicalDocumentPhotoThumbnail against synthetic files.
enum Phase { case active, foregroundActive }
@MainActor final class UIApplication {
    static let shared = UIApplication()
    let applicationState = Phase.active
    var isProtectedDataAvailable = true
}

final class Scene { let activationState = Phase.foregroundActive }
struct Screen { let scale = 1 }
final class UIWindow { let isKeyWindow = true; let windowScene: Scene? = Scene(); let screen = Screen() }
struct UIImage { init?(data _: Data, scale _: Int) {} }
final class ImageView {
    enum Mode { case scaleAspectFit, scaleAspectFill }
    var contentMode = Mode.scaleAspectFill
    var isHidden = true
    var image: UIImage?
}

@MainActor final class ThumbnailViewerStub {
    func retire() {}
    func suspendPending() {}
    func resumePending() {}
    func redrawOnReturn() {}
    func tileDetached(_: ViewBase) {
        suspendPending()
    }
}

@MainActor class ViewBase {
    func didMoveToWindow() {}
}

enum MedicalDocumentFileStore {
    static let supportedExtensions: Set<String> = ["pdf", "txt", "jpg", "heic", "png"]
    static func contentHash(_ data: Data) -> String {
        "sha256:" + SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

@MainActor enum MedicalDocumentThumbnailReadPort {
    struct VisibleSource {
        let sourceID: String
        let expectedHash: String
        let current: @MainActor () -> Bool
        let workerCurrent: @Sendable () -> Bool
    }

    final class Fence: @unchecked Sendable {
        private let lock = NSLock()
        private var admitted = true
        func current() -> Bool {
            lock.withLock { admitted }
        }

        func retire() {
            lock.withLock { admitted = false }
        }
    }

    enum Outcome { case read(MedicalDocumentPhotoThumbnail.Result), interrupted, failed }
    static let canAccept = true
    static var root = URL(fileURLWithPath: "/")
    static var reads: [String] = []
    static var hold = false
    static var waiting: CheckedContinuation<Void, Never>?

    static func read(_ source: VisibleSource) async -> Outcome {
        reads.append(source.sourceID)
        if hold {
            await withCheckedContinuation { waiting = $0 }
        }
        guard source.current(), source.workerCurrent(), !Task.isCancelled else { return .interrupted }
        guard let value = MedicalDocumentPhotoThumbnail.decode(
            root: root, sourceID: source.sourceID, expectedHash: source.expectedHash,
            current: { source.workerCurrent() }, protected: { _ in true },
        ) else { return .failed }
        return .read(value)
    }
}

/// The synthetic document that the Gallery UI test imports and opens.
func galleryDocument() -> (String, String, Data) {
    let path = "scripts/ci/fixtures/synthetic-medical-document.png"
    return try! ("gallery", "png", Data(contentsOf: URL(fileURLWithPath: path)))
}

@MainActor func verifySceneThumbnailRegression(_ document: Host, _ actualPDF: Original) async {
    document.phaseForHost(false)
    check("scene-keeps-painted", document.view.image != nil && reads(actualPDF.id) == 1, "settled preview stays")
    document.phaseForHost(true)
    let sceneFile = write(newID(), "pdf", syntheticPDF())
    let sceneTile = Host()
    _ = select(sceneTile, sceneFile)
    MedicalDocumentThumbnailReadPort.hold = true
    sceneTile.move(to: screen)
    await waitUntil { MedicalDocumentThumbnailReadPort.waiting != nil }
    let staleSceneRead = sceneTile.work
    sceneTile.phaseForHost(false)
    let stale = MedicalDocumentThumbnailReadPort.waiting
    MedicalDocumentThumbnailReadPort.waiting = nil
    sceneTile.phaseForHost(true)
    await waitUntil { MedicalDocumentThumbnailReadPort.waiting != nil }
    stale?.resume()
    await staleSceneRead?.value
    check("scene-aba-no-paint", sceneTile.view.image == nil && reads(sceneFile.id) == 2, "old pending read cannot win after scene return")
    MedicalDocumentThumbnailReadPort.hold = false
    MedicalDocumentThumbnailReadPort.waiting?.resume()
    MedicalDocumentThumbnailReadPort.waiting = nil
    await settle(sceneTile)
    check("scene-return-fresh", sceneTile.view.image != nil && reads(sceneFile.id) == 2, "only fresh request paints")
}

func newID() -> String {
    UUID().uuidString.lowercased()
}

@MainActor func verifyFrozenProjection() {
    var projection = MedicalDocumentSettledProjection<Int, String>()
    var preparations = 0
    var admission = true
    var freshAllowed = true
    func display(_ layout: Int) -> (output: String, refreshed: Bool)? {
        projection.resolve(layout, mayPrepare: { freshAllowed }, prepare: {
            preparations += 1
            return layout == 1 ? "exact old visible range" : "wider visible range"
        }, publish: { admission })
    }
    check("initial-visible-projection", display(1)?.output == "exact old visible range"
        && preparations == 1, "exact initial TXT range")
    freshAllowed = false
    check("locked-relayout-does-not-read-new-text", display(2)?.output == "exact old visible range"
        && preparations == 1, "same bitmap and same accessibility range")
    freshAllowed = true
    admission = false
    check("revoke-during-prepare-retains-only-old-projection", display(2)?.output == "exact old visible range"
        && preparations == 2, "new layout prepared but never published")
    admission = true
    check("unlock-commits-fresh-layout", display(2)?.output == "wider visible range" && preparations == 3,
          "replacement visible range only after fresh authorization")
    projection.clear()
    freshAllowed = false
    check("real-retirement-clears-projection", display(2) == nil && preparations == 3, "no retained bitmap or label")
}
