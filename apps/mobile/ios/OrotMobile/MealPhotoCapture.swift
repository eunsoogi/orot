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
    /// One loader per photo in selection order; the photos are read later, one at a time.
    typealias Completion = ([MealPhotoOriginalLoader]?) -> Void

    private var completion: Completion?
    private weak var presented: UIViewController?

    deinit {
        // The picker delegates and the camera encoder don't retain the capture.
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

    /// Returns loaders for any number of selected originals; nil when the person cancels.
    func pickPhotos(from presenter: UIViewController, completion: @escaping Completion) {
        guard begin(completion) else { return }
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        // 0 lets the person select any number.
        configuration.selectionLimit = 0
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
        guard picker === presented else { return }
        let providers = results.map(\.itemProvider)
        picker.dismiss(animated: true) { [weak self] in
            guard picker === self?.presented else { return }
            self?.finish(providers.isEmpty ? nil : providers.map(Self.loader))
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
            DispatchQueue.main.async { self?.finish(data.map { data in [{ $0(data); return nil }] } ?? []) }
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

    private func finish(_ originals: [MealPhotoOriginalLoader]?) {
        guard let completion else { return }
        self.completion = nil
        presented = nil
        completion(originals)
    }

    /// A missing image representation is a known unsupported input (empty bytes).
    /// An advertised original that cannot be read returns nil, not a format verdict.
    private static func loader(_ provider: NSItemProvider) -> MealPhotoOriginalLoader {
        { loaded in
            guard let type = provider.registeredTypeIdentifiers.first(where: {
                UTType($0)?.conforms(to: .image) == true
            }) else { loaded(Data()); return nil }
            return provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in loaded(data) }
        }
    }
}
