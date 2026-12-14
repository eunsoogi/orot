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
