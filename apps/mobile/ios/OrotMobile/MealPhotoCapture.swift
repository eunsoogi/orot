import AVFoundation
import Photos
import PhotosUI
import React
import UIKit
import UniformTypeIdentifiers

/// Presents the system photo picker or camera for meal photos, one request at a time.
///
/// The picker needs no photo library permission: it returns only the photos the person
/// selects. Camera shots stay inside Orot and are never written to the photo library.
/// Cancelling either screen, or swiping it away, resolves with no photos.
final class MealPhotoCapture: NSObject, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate,
    UINavigationControllerDelegate, UIAdaptivePresentationControllerDelegate
{
    typealias Completion = ([Data]?) -> Void

    static let pickerLimit = 10
    private var completion: Completion?
    private weak var presented: UIViewController?

    deinit {
        // The picker delegates and pending byte loaders don't retain the capture.
        // A still-owned completion must settle as cancellation when they lose it.
        if let completion {
            DispatchQueue.main.async { completion(nil) }
        }
    }

    var isActive: Bool {
        completion != nil
    }

    static var cameraAvailable: Bool {
        UIImagePickerController.isSourceTypeAvailable(.camera)
    }

    static func cameraAuthorization() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: "authorized"
        case .denied: "denied"
        case .restricted: "restricted"
        case .notDetermined: "notDetermined"
        @unknown default: "denied"
        }
    }

    /// Returns the selected originals in selection order; nil when the person cancels.
    func pickPhotos(from presenter: UIViewController, limit: Int, completion: @escaping Completion) {
        guard begin(completion) else { return }
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = max(1, min(limit, Self.pickerLimit))
        configuration.selection = .ordered
        configuration.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, from: presenter)
    }

    /// Returns one camera shot as JPEG data; nil when the person cancels.
    func capturePhoto(from presenter: UIViewController, completion: @escaping Completion) {
        guard Self.cameraAvailable else {
            completion(nil)
            return
        }
        guard begin(completion) else { return }
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.mediaTypes = [UTType.image.identifier]
        camera.cameraCaptureMode = .photo
        camera.delegate = self
        present(camera, from: presenter)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard picker === presented else { return }
        let providers = results.map(\.itemProvider)
        guard !providers.isEmpty else { return finish(nil) }
        Self.loadOriginals(providers) { [weak self] originals in
            self?.finish(originals)
        }
    }

    func imagePickerController(
        _ camera: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any],
    ) {
        camera.dismiss(animated: true)
        guard camera === presented else { return }
        let image = info[.originalImage] as? UIImage
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let data = image?.jpegData(compressionQuality: 0.92)
            DispatchQueue.main.async { self?.finish(data.map { [$0] } ?? []) }
        }
    }

    func imagePickerControllerDidCancel(_ camera: UIImagePickerController) {
        camera.dismiss(animated: true)
        guard camera === presented else { return }
        finish(nil)
    }

    func presentationControllerDidDismiss(_ controller: UIPresentationController) {
        guard controller.presentedViewController === presented else { return }
        finish(nil)
    }

    private func begin(_ completion: @escaping Completion) -> Bool {
        guard self.completion == nil else {
            completion(nil)
            return false
        }
        self.completion = completion
        return true
    }

    private func present(_ controller: UIViewController, from presenter: UIViewController) {
        presented = controller
        presenter.present(controller, animated: true) { [weak self] in
            if controller.presentingViewController !== presenter {
                self?.finish(nil)
            }
        }
        controller.presentationController?.delegate = self
    }

    private func finish(_ originals: [Data]?) {
        guard let completion else { return }
        self.completion = nil
        presented = nil
        completion(originals)
    }

    /// Loads each provider's original bytes in order. An item that cannot be read becomes empty
    /// data, which the importer reports as unsupported instead of dropping it silently.
    private static func loadOriginals(_ providers: [NSItemProvider], completion: @escaping ([Data]) -> Void) {
        var originals = [Data](repeating: Data(), count: providers.count)
        let group = DispatchGroup()
        for (index, provider) in providers.enumerated() {
            guard let type = provider.registeredTypeIdentifiers.first(where: {
                UTType($0)?.conforms(to: .image) == true
            }) else { continue }
            group.enter()
            provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                DispatchQueue.main.async {
                    if let data {
                        originals[index] = data
                    }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) { completion(originals) }
    }
}

/// Re-fetch every asset under the current Photos permission and local day.
/// Previewing does not create files. A changed asset must be reviewed again.
extension MealPhotoModule {
    private func dayOptions(_ day: String) -> PHFetchOptions? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        guard let start = formatter.date(from: day), formatter.string(from: start) == day,
              let end = Calendar.current.date(byAdding: .day, value: 1, to: start) else { return nil }
        let options = PHFetchOptions()
        options.includeHiddenAssets = false
        options.predicate = NSPredicate(
            format: "creationDate >= %@ AND creationDate < %@ AND mediaType == %d AND (mediaSubtypes & %d) == 0",
            start as NSDate, min(end, Date()) as NSDate, PHAssetMediaType.image.rawValue,
            PHAssetMediaSubtype.photoScreenshot.rawValue,
        )
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        return options
    }

    @objc(dayPhotos:resolver:rejecter:)
    func dayPhotos(_ day: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            guard status == .authorized || status == .limited, let options = self.dayOptions(day) else {
                resolve(["access": status == .restricted ? "restricted" : "denied"])
                return
            }
            options.fetchLimit = 301
            let photos = PHAsset.fetchAssets(with: options)
            let ids = (0 ..< min(300, photos.count)).map { photos.object(at: $0).localIdentifier }
            resolve(["access": status == .limited ? "limited" : "full", "ids": ids, "more": photos.count > 300])
        }
    }

    @objc(extendDayAccess:rejecter:)
    func extendDayAccess(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            guard let presenter = Self.activePresenter() else { resolve(nil); return }
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: presenter) { _ in resolve(nil) }
        }
    }

    @objc(dayPhoto:day:saveHash:resolver:rejecter:)
    func dayPhoto(
        _ identifier: String, day: String, saveHash: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        work.async {
            guard let options = self.dayOptions(day),
                  let asset = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: options).firstObject,
                  let date = asset.creationDate, !asset.isHidden, !asset.mediaSubtypes.contains(.photoScreenshot),
                  asset.mediaType == .image, date <= Date() else { resolve(nil); return }
            let revision = MealPhotoProcessor.cloudRevision(id: identifier, created: date, modified: asset.modificationDate)
            if let saveHash, saveHash.hasPrefix("cloud:"), saveHash != revision {
                resolve(nil); return
            }
            let request = PHImageRequestOptions()
            request.isSynchronous = true
            request.isNetworkAccessAllowed = saveHash != nil
            request.version = .current
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: request) { data, _, _, info in
                if data == nil, saveHash == nil, let revision, info?[PHImageResultIsInCloudKey] as? Bool == true {
                    self.resolveCloudPreview(asset, date: date, revision: revision, resolve: resolve)
                    return
                }
                guard let data, data.count <= MealPhotoProcessor.maxSourceBytes else { resolve(nil); return }
                let hash = MealPhotoProcessor.contentHash(data)
                if let saveHash {
                    guard hash == saveHash || saveHash == revision else { resolve(nil); return }
                    resolve(MealPhotoImporter(store: self.store).importOriginal(data))
                } else {
                    guard let jpeg = try? MealPhotoProcessor.classificationThumbnail(data) else { resolve(nil); return }
                    resolve(["assetLocalId": identifier, "assetAt": ISO8601DateFormatter().string(from: date),
                             "contentHash": hash, "jpeg": jpeg.base64EncodedString()])
                }
            }
        }
    }
}
