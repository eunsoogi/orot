@testable import Orot
import UIKit
import XCTest

/// Uses UIKit's real presentation lifecycle; the page below a sheet relies on this report to stay still.
final class NavigationSystemSheetIntegrationTests: OrotFailFastTestCase {
    @MainActor
    func testShareSheetIsReportedUntilUIKitRemovesIt() throws {
        let page = try makePage()
        defer { page.close() }
        XCTAssertNil(page.latest["systemSheetPresented"])

        let sheet = UIActivityViewController(activityItems: ["synthetic meal"], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = page.controller.view
        present(sheet, from: page.controller)
        page.sensor.setNeedsLayout()
        page.sensor.layoutIfNeeded()
        XCTAssertEqual(page.latest["systemSheetPresented"] as? Bool, true)

        // No layout is requested here: the end of the dismissal alone must refresh the page.
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { page.latest["systemSheetPresented"] == nil }
        }, object: nil)
        page.controller.dismiss(animated: true)
        XCTAssertEqual(page.latest["systemSheetPresented"] as? Bool, true, "A closing sheet still covers the page")
        wait(for: [removed], timeout: 10)
        XCTAssertNil(page.controller.presentedViewController)
    }

    @MainActor
    func testAppOwnedModalIsNotReportedAsSystemSheet() throws {
        let page = try makePage()
        defer { page.close() }
        let modal = AppOwnedModal()
        present(modal, from: page.controller)
        page.sensor.setNeedsLayout()
        page.sensor.layoutIfNeeded()
        XCTAssertNil(page.latest["systemSheetPresented"])
        let dismissed = expectation(description: "modal dismissed")
        page.controller.dismiss(animated: false) { dismissed.fulfill() }
        wait(for: [dismissed], timeout: 10)
    }

    @MainActor
    private func present(_ controller: UIViewController, from presenter: UIViewController) {
        let presented = expectation(description: "controller presented")
        presenter.present(controller, animated: true) { presented.fulfill() }
        wait(for: [presented], timeout: 10)
    }

    @MainActor
    private func makePage() throws -> SensorPage {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        return SensorPage(scene: scene)
    }
}

private final class AppOwnedModal: UIViewController {}

/// One key window with the production sensor and the last payload it sent.
@MainActor
private final class SensorPage {
    let controller = UIViewController()
    let sensor: NavigationGeometryView
    private(set) var latest: [AnyHashable: Any] = [:]
    private let window: UIWindow
    private let previous: UIWindow?

    init(scene: UIWindowScene) {
        previous = scene.windows.first(where: \.isKeyWindow)
        window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        sensor = NavigationGeometryView(frame: controller.view.bounds)
        sensor.onGeometryChange = { [weak self] payload in
            self?.latest = payload ?? [:]
        }
        controller.view.addSubview(sensor)
        sensor.layoutIfNeeded()
    }

    func close() {
        window.isHidden = true
        previous?.makeKeyAndVisible()
    }
}
