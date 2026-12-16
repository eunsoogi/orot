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
final class UIWindow { let windowScene: Scene? = Scene(); let screen = Screen() }
struct UIImage { init?(data _: Data, scale _: Int) {} }
final class ImageView {
    enum Mode { case scaleAspectFit, scaleAspectFill }
    var contentMode = Mode.scaleAspectFill
    var isHidden = true
    var image: UIImage?
}

@MainActor final class ThumbnailViewerStub {
    func retire() {}
    func cancelPending() {}
    func redrawOnReturn() {}
    func tileDetached(_: ViewBase) {
        cancelPending()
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
