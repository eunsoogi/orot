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
        // A real app-owned modal has local UIKit insets and controller-relative
        // geometry. Window insets alone cannot represent this provider owner.
        modal.additionalSafeAreaInsets.top = 24
        modal.view.setNeedsLayout()
        modal.view.layoutIfNeeded()
        let host = UIView(frame: modal.view.bounds)
        modal.view.addSubview(host)
        let localSensor = NavigationGeometryView(frame: host.bounds)
        var readings: [[AnyHashable: Any]] = []
        localSensor.onGeometryChange = { readings.append(contentsOf: [try? XCTUnwrap($0)].compactMap(\.self)) }
        var localReadings: [[AnyHashable: Any]] = []
        localSensor.onLocalSurfaceChange = { localReadings.append(contentsOf: [try? XCTUnwrap($0)].compactMap(\.self)) }
        host.addSubview(localSensor)
        localSensor.layoutIfNeeded()
        let window = try XCTUnwrap(localSensor.window)
        XCTAssertEqual(localSensor.safeAreaInsets, host.safeAreaInsets)
        XCTAssertNotEqual(localSensor.safeAreaInsets, window.safeAreaInsets)
        XCTAssertEqual(localSensor.convert(localSensor.bounds, to: modal.view), host.frame)
        let attached = try XCTUnwrap(localReadings.last)
        let firstGeneration = try XCTUnwrap(attached["generation"] as? NSNumber)
        let initialLocalInsets = try XCTUnwrap(attached["insets"] as? [String: Double])
        XCTAssertEqual(initialLocalInsets["top"], Double(host.safeAreaInsets.top))
        XCTAssertEqual(initialLocalInsets["right"], Double(host.safeAreaInsets.right))
        XCTAssertEqual(initialLocalInsets["bottom"], Double(host.safeAreaInsets.bottom))
        XCTAssertEqual(initialLocalInsets["left"], Double(host.safeAreaInsets.left))
        // Both interior placements have zero local insets but different
        // controller-relative origins. An inset-only event loses this change.
        let safeFrame = modal.view.safeAreaLayoutGuide.layoutFrame
        let first = safeFrame.insetBy(dx: 8, dy: 8)
        let second = first.offsetBy(dx: 2, dy: 2)
        XCTAssertTrue(safeFrame.contains(first))
        XCTAssertTrue(safeFrame.contains(second))
        host.frame = first
        localSensor.frame = host.bounds
        localSensor.setNeedsLayout()
        localSensor.layoutIfNeeded()
        XCTAssertEqual(localSensor.safeAreaInsets, .zero)
        XCTAssertEqual(localSensor.convert(localSensor.bounds, to: modal.view), first)
        let firstViewport = try XCTUnwrap(readings.last?["viewportBounds"] as? [String: Double])
        let firstLocal = try XCTUnwrap(localReadings.last)
        XCTAssertEqual(firstLocal["generation"] as? NSNumber, firstGeneration)
        let firstFrame = try XCTUnwrap(firstLocal["frame"] as? [String: Double])
        XCTAssertEqual(firstFrame["x"], Double(first.minX))
        XCTAssertEqual(firstFrame["y"], Double(first.minY))
        let zeroInsets = try XCTUnwrap(firstLocal["insets"] as? [String: Double])
        XCTAssertTrue(zeroInsets.values.allSatisfy { $0 == 0 })
        let secondHost = UIView(frame: second)
        modal.view.addSubview(secondHost)
        readings.removeAll()
        localReadings.removeAll()
        localSensor.removeFromSuperview()
        XCTAssertNotNil(readings.last?["windowDetached"])
        XCTAssertEqual(localReadings.last?["generation"] as? NSNumber, firstGeneration)
        XCTAssertEqual(localReadings.last?["detached"] as? Bool, true)
        secondHost.addSubview(localSensor)
        localSensor.frame = secondHost.bounds
        localSensor.setNeedsLayout()
        localSensor.layoutIfNeeded()
        XCTAssertEqual(localSensor.safeAreaInsets, .zero)
        XCTAssertEqual(localSensor.convert(localSensor.bounds, to: modal.view), second)
        let secondViewport = try XCTUnwrap(readings.last?["viewportBounds"] as? [String: Double])
        XCTAssertNotEqual(firstViewport, secondViewport)
        let secondLocal = try XCTUnwrap(localReadings.last)
        let secondGeneration = try XCTUnwrap(secondLocal["generation"] as? NSNumber)
        XCTAssertGreaterThan(secondGeneration.uint64Value, firstGeneration.uint64Value)
        XCTAssertEqual(secondLocal["insets"] as? [String: Double], zeroInsets)
        let secondFrame = try XCTUnwrap(secondLocal["frame"] as? [String: Double])
        XCTAssertEqual(secondFrame["x"], Double(second.minX))
        XCTAssertEqual(secondFrame["y"], Double(second.minY))
        XCTAssertEqual(secondViewport["x"], Double(localSensor.convert(localSensor.bounds, to: window).minX))
        XCTAssertEqual(secondViewport["y"], Double(localSensor.convert(localSensor.bounds, to: window).minY))
        // Direct route host uses the very same UIView with no window observer.
        let routeSensor = NavigationGeometryView(frame: secondHost.bounds, keyboard: nil)
        var routeWindowEvents: [[AnyHashable: Any]] = []
        var routeLocalEvents: [[AnyHashable: Any]] = []
        routeSensor.onGeometryChange = { routeWindowEvents.append(contentsOf: [try? XCTUnwrap($0)].compactMap(\.self)) }
        routeSensor.onLocalSurfaceChange = { routeLocalEvents.append(contentsOf: [try? XCTUnwrap($0)].compactMap(\.self)) }
        secondHost.addSubview(routeSensor)
        routeSensor.layoutIfNeeded()
        let routeMetric = try XCTUnwrap(routeLocalEvents.last)
        XCTAssertEqual(routeMetric["frame"] as? [String: Double], secondFrame)
        XCTAssertEqual(routeMetric["insets"] as? [String: Double], zeroInsets)
        routeSensor.removeFromSuperview()
        XCTAssertEqual(routeLocalEvents.last?["detached"] as? Bool, true)
        host.addSubview(routeSensor)
        routeSensor.frame = host.bounds
        routeSensor.setNeedsLayout()
        routeSensor.layoutIfNeeded()
        XCTAssertEqual(routeLocalEvents.last?["frame"] as? [String: Double], firstFrame)
        XCTAssertTrue(routeWindowEvents.isEmpty, "A local-only route must not start window/keyboard observation")
        try verifyLocalReceiptReplay(in: host, reparentTo: secondHost)
        let dismissed = expectation(description: "modal dismissed")
        page.controller.dismiss(animated: false) { dismissed.fulfill() }
        wait(for: [dismissed], timeout: 10)
    }

    @MainActor
    private func verifyLocalReceiptReplay(in first: UIView, reparentTo second: UIView) throws {
        let probe = UIView(frame: first.bounds)
        first.addSubview(probe)
        defer { probe.removeFromSuperview() }
        let observation = NavigationLocalSurfaceObservation()
        var delivered: [[AnyHashable: Any]] = []
        var lost: [AnyHashable: Any]?
        let initialReplay = expectation(description: "first native receipt re-delivered")
        var newGeneration: NSNumber?
        var dropNext = false
        var lostLatest: [AnyHashable: Any]?
        let newReplay = expectation(description: "current reattachment receipt re-delivered")
        let sink: ([AnyHashable: Any]?) -> Void = { payload in
            guard let payload else { return }
            if lost == nil {
                lost = payload
                return
            }
            if dropNext {
                dropNext = false; lostLatest = payload; return
            }
            delivered.append(payload)
            if payload["detached"] == nil,
               payload["generation"] as? NSNumber == lost?["generation"] as? NSNumber
            {
                initialReplay.fulfill()
            }
            if let newGeneration, payload["generation"] as? NSNumber == newGeneration {
                newReplay.fulfill()
            }
        }
        observation.observe(probe, send: sink)
        let firstReceipt = try XCTUnwrap(lost)
        observation.observe(probe, send: sink)
        XCTAssertTrue(delivered.isEmpty, "Repeated layout must not act as a delivery poll")
        wait(for: [initialReplay], timeout: 10)
        XCTAssertEqual(delivered.count, 1)
        XCTAssertEqual(delivered.last?["revision"] as? NSNumber, firstReceipt["revision"] as? NSNumber)
        XCTAssertEqual(delivered.last?["frame"] as? [String: Double], firstReceipt["frame"] as? [String: Double])
        observation.observe(probe, send: sink)
        XCTAssertEqual(delivered.count, 1, "An identical sample is not re-delivered after the bounded replay")
        probe.removeFromSuperview()
        observation.observe(probe, send: sink)
        second.addSubview(probe)
        probe.frame = second.bounds
        observation.observe(probe, send: sink)
        let beforeZero = delivered.count; probe.frame = .zero
        let zeroTurn = expectation(description: "zero-size deferred receipt is skipped")
        DispatchQueue.main.async { zeroTurn.fulfill() }
        wait(for: [zeroTurn], timeout: 10)
        XCTAssertEqual(delivered.count, beforeZero)
        probe.removeFromSuperview()
        observation.observe(probe, send: sink)
        first.addSubview(probe)
        probe.frame = first.bounds
        observation.observe(probe, send: sink)
        let initialRevision = delivered.last?["revision"] as? NSNumber
        dropNext = true
        probe.frame = first.bounds.insetBy(dx: 2, dy: 2)
        observation.observe(probe, send: sink)
        newGeneration = try XCTUnwrap(lostLatest?["generation"] as? NSNumber)
        let currentRevision = lostLatest?["revision"] as? NSNumber
        XCTAssertNotEqual(initialRevision, currentRevision)
        let count = delivered.count
        wait(for: [newReplay], timeout: 10)
        XCTAssertEqual(delivered.count, count + 1, "A stale queued delivery must not fire")
        XCTAssertEqual(delivered.last?["generation"] as? NSNumber, newGeneration)
        XCTAssertEqual(delivered.last?["revision"] as? NSNumber, currentRevision)
        XCTAssertEqual(delivered.last?["frame"] as? [String: Double], lostLatest?["frame"] as? [String: Double])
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
