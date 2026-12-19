@testable import Orot
import UIKit
import UniformTypeIdentifiers
import XCTest

/// Gives anchor tests a bare key window in the active scene and restores the app window afterward.
@MainActor
final class WindowPresentationAnchorTestWindow {
    let window: UIWindow
    private let originalWindow: UIWindow

    init() throws {
        let keyWindows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .flatMap(\.windows)
            .filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0 }
        XCTAssertEqual(keyWindows.count, 1)
        let originalWindow = try XCTUnwrap(keyWindows.first)
        let scene = try XCTUnwrap(originalWindow.windowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = originalWindow.frame
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        self.originalWindow = originalWindow
        self.window = window
    }

    func restore() {
        window.isHidden = true
        originalWindow.makeKeyAndVisible()
    }
}

extension WindowPresentationAnchorIntegrationTests {
    @MainActor
    func assertBridgeFallbackSelectsRootPresenter(in window: UIWindow, root: UIViewController) throws {
        XCTAssertTrue(root.children.isEmpty)
        XCTAssertNil(root.presentedViewController)
        root.definesPresentationContext = true
        let anchor = try XCTUnwrap(WindowPresentationAnchor.resolve(foregroundKeyWindows: [window]))
        let controller = UIViewController()
        controller.modalPresentationStyle = .overCurrentContext
        var didPresent: Bool?
        let presented = expectation(description: "Bridge fallback presents from the root-only controller")
        anchor.present(controller, animated: false) { result in
            didPresent = result
            presented.fulfill()
        }
        wait(for: [presented], timeout: 5)
        XCTAssertEqual(didPresent, true)
        XCTAssertTrue(controller.presentingViewController === root)
        XCTAssertTrue(anchor.presentedControllerSharesWindow(controller))
        let dismissed = expectation(description: "The root-only presentation is dismissed")
        controller.dismiss(animated: false) { dismissed.fulfill() }
        wait(for: [dismissed], timeout: 5)
        XCTAssertNil(controller.presentingViewController)
    }

    @MainActor
    func assertBridgeFallbackSelectsVisibleModalPresenter(in window: UIWindow, root: UIViewController) throws {
        let visibleChild = try XCTUnwrap(root.children.last)
        XCTAssertTrue(visibleChild.viewIfLoaded?.window === window)

        let visiblePresenter = UIViewController()
        visiblePresenter.modalPresentationStyle = .overFullScreen
        visiblePresenter.definesPresentationContext = true
        let modalPresented = expectation(description: "The test-owned root presents a visible modal")
        root.present(visiblePresenter, animated: false) { modalPresented.fulfill() }
        wait(for: [modalPresented], timeout: 5)
        XCTAssertTrue(visiblePresenter.presentingViewController === root)
        XCTAssertTrue(visiblePresenter.viewIfLoaded?.window === window)

        // Bridge fallback must select the visible modal instead of the covered root or child.
        let anchor = try XCTUnwrap(WindowPresentationAnchor.resolve(foregroundKeyWindows: [window]))
        XCTAssertTrue(anchor.window === window)
        XCTAssertTrue(anchor.isCurrent)

        let popover = UIViewController()
        popover.modalPresentationStyle = .popover
        XCTAssertEqual(anchor.apply(to: popover), true)
        let item = try XCTUnwrap(popover.popoverPresentationController?.sourceItem as? UIView)
        XCTAssertTrue(item.superview === visiblePresenter.view)
        let region = CGRect(
            x: visiblePresenter.view.bounds.midX,
            y: visiblePresenter.view.bounds.midY,
            width: 1,
            height: 1,
        )
        XCTAssertEqual(item.frame(in: window), visiblePresenter.view.convert(region, to: window))

        let nestedController = UIViewController()
        nestedController.modalPresentationStyle = .overCurrentContext
        var didPresent: Bool?
        let nestedPresented = expectation(description: "The selected modal presents in its current context")
        anchor.present(nestedController, animated: false) { result in
            didPresent = result
            nestedPresented.fulfill()
        }
        wait(for: [nestedPresented], timeout: 5)
        XCTAssertEqual(didPresent, true)
        XCTAssertTrue(nestedController.presentingViewController === visiblePresenter)
        XCTAssertTrue(anchor.presentationRelationshipMatches(nestedController))
        XCTAssertTrue(anchor.presentedControllerSharesWindow(nestedController))

        let nestedDismissed = expectation(description: "The nested presentation is dismissed")
        nestedController.dismiss(animated: false) { nestedDismissed.fulfill() }
        wait(for: [nestedDismissed], timeout: 5)
        let modalDismissed = expectation(description: "The visible modal is dismissed")
        visiblePresenter.dismiss(animated: false) { modalDismissed.fulfill() }
        wait(for: [modalDismissed], timeout: 5)
        XCTAssertNil(visiblePresenter.presentingViewController)
    }

    @MainActor
    func assertDateAnchorOwnsTheCurrentRequest() throws {
        let fixture = try WindowPresentationAnchorTestWindow()
        defer { fixture.restore() }
        let root = try XCTUnwrap(fixture.window.rootViewController)
        root.loadViewIfNeeded()
        let picker = DateSelectionSheetAnchor(frame: CGRect(x: 12, y: 18, width: 200, height: 230))
        let keys = ["title", "cancel", "done", "preserveOriginal", "invalidTitle", "invalidMessage", "confirm",
                    "previousMonth", "nextMonth", "chooseMonthYear", "expanded", "collapsed", "today", "monthColumn", "yearColumn"]
        let copy = Dictionary(uniqueKeysWithValues: keys.map { ($0, $0) })
        func request(_ id: Int) -> NSDictionary {
            ["id": id, "date": "", "initial": "2035-06-04", "locale": "en-US", "copy": copy]
        }
        var events: [[AnyHashable: Any]] = []
        let completed = expectation(description: "Only the currently owned native request completes")
        picker.onResult = {
            if let value = $0 {
                events.append(value)
                if value["id"] as? Int == 2 {
                    completed.fulfill()
                }
            }
        }
        picker.request = request(1)
        XCTAssertTrue(events.isEmpty)
        XCTAssertNil(root.presentedViewController)

        root.view.addSubview(picker)
        picker.layoutIfNeeded()
        let first = try XCTUnwrap(root.presentedViewController as? DateSelectionSheetController)
        picker.request = request(2)
        let replaced = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated {
                guard let second = root.presentedViewController as? DateSelectionSheetController else { return false }
                return second !== first && !second.isBeingPresented
            }
        }, object: nil)
        wait(for: [replaced], timeout: 5)
        let second = try XCTUnwrap(root.presentedViewController as? DateSelectionSheetController)
        XCTAssertFalse(first.accessibilityPerformEscape())
        XCTAssertTrue(second.accessibilityPerformEscape())
        wait(for: [completed], timeout: 5)
        XCTAssertEqual(events.compactMap { $0["id"] as? Int }, [2])
        XCTAssertNil(events.first?["error"])
    }
}

extension WindowPresentationAnchorIntegrationTests {
    @MainActor
    func testMedicalDocumentPickerIgnoresCallbacksFromAnUnownedPicker() throws {
        let fixture = try WindowPresentationAnchorTestWindow()
        defer { fixture.restore() }
        let root = try XCTUnwrap(fixture.window.rootViewController)
        let module = MedicalDocumentImportModule()
        var resolutions: [Any?] = []
        var rejectionCodes: [String] = []
        module.pickMedicalDocument { resolved in
            resolutions.append(resolved)
        } rejecter: { code, _, _ in
            rejectionCodes.append(code ?? "")
        }

        let presented = expectation(description: "The actual Files picker is attached")
        let observation = Task { @MainActor in
            while !Task.isCancelled {
                if root.presentedViewController?.viewIfLoaded?.window === fixture.window {
                    presented.fulfill()
                    return
                }
                try? await Task.sleep(for: .milliseconds(20))
            }
        }
        defer { observation.cancel() }
        wait(for: [presented], timeout: 5)
        let picker = try XCTUnwrap(root.presentedViewController as? UIDocumentPickerViewController)

        let unowned = UIDocumentPickerViewController(forOpeningContentTypes: [.plainText], asCopy: false)
        module.documentPickerWasCancelled(unowned)
        module.documentPicker(unowned, didPickDocumentsAt: [])
        XCTAssertTrue(resolutions.isEmpty)
        XCTAssertTrue(rejectionCodes.isEmpty)
        XCTAssertTrue(root.presentedViewController === picker)

        let dismissed = expectation(description: "Owned Files picker dismissed")
        picker.dismiss(animated: false) { dismissed.fulfill() }
        wait(for: [dismissed], timeout: 5)
        module.documentPickerWasCancelled(picker)
        module.documentPickerWasCancelled(picker)
        XCTAssertEqual(resolutions.count, 1)
        XCTAssertTrue((resolutions.first ?? nil) is NSNull)
        XCTAssertTrue(rejectionCodes.isEmpty)
    }

    @MainActor
    func testRejectedMedicalPickerDismissesOnlyTheOwnedModalWhenTheKeyWindowChanges() throws {
        let fixture = try WindowPresentationAnchorTestWindow()
        let window = fixture.window
        defer { fixture.restore() }
        let root = try XCTUnwrap(window.rootViewController)
        root.loadViewIfNeeded()
        let anchor = try XCTUnwrap(WindowPresentationAnchor.resolve(foregroundKeyWindows: [window]))

        let replacement = try UIWindow(windowScene: XCTUnwrap(window.windowScene))
        replacement.frame = window.frame
        let foreignRoot = UIViewController()
        replacement.rootViewController = foreignRoot
        defer { replacement.isHidden = true }
        let rejected = MedicalPickerTestTransitionController()
        rejected.modalPresentationStyle = .pageSheet
        rejected.afterAppearance = { replacement.makeKeyAndVisible() }
        let dismissed = expectation(description: "The exact rejected picker is dismissed")
        anchor.present(rejected, animated: false) { didPresent in
            XCTAssertFalse(didPresent)
            XCTAssertFalse(window.isKeyWindow)
            XCTAssertTrue(root.presentedViewController === rejected)
            XCTAssertTrue(anchor.dismissRejectedMedicalDocumentPicker(rejected) {
                dismissed.fulfill()
            })
        }
        wait(for: [dismissed], timeout: 5)
        XCTAssertNil(root.presentedViewController)
        XCTAssertNil(rejected.presentingViewController)

        let foreign = UIViewController()
        let foreignPresented = expectation(description: "Unrelated window presents its own modal")
        foreignRoot.present(foreign, animated: false) { foreignPresented.fulfill() }
        wait(for: [foreignPresented], timeout: 5)
        XCTAssertFalse(anchor.dismissRejectedMedicalDocumentPicker(foreign))
        XCTAssertTrue(foreignRoot.presentedViewController === foreign)
        XCTAssertFalse(anchor.dismissRejectedMedicalDocumentPicker(rejected))
    }
}

private final class MedicalPickerTestTransitionController: UIViewController {
    var afterAppearance: (() -> Void)?

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        afterAppearance?()
        afterAppearance = nil
    }
}
