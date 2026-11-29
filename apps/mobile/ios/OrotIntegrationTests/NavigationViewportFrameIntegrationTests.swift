@testable import Orot
import UIKit
import XCTest

/// Models the keyboard-contracted viewport and bottom overlay without changing action identity.
/// Deterministic UIKit geometry is a regression fixture, not actual keyboard acceptance.
final class NavigationViewportFrameIntegrationTests: OrotFailFastTestCase {
    /// Distinguishes UIKit window geometry from a contracted rendering host.
    @MainActor
    func testGeometryPayloadSeparatesActualWindowFromContractedSensor() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 951, height: 669)
        let host = UIView(frame: CGRect(x: 24, y: 10, width: 843, height: 625))
        window.addSubview(host)
        let sensor = NavigationGeometryView(frame: host.bounds)
        host.addSubview(sensor)
        var snapshot: [AnyHashable: Any]?
        sensor.onGeometryChange = { snapshot = $0 }
        sensor.layoutIfNeeded()
        let payload = try XCTUnwrap(snapshot)
        let windowBounds = try XCTUnwrap(payload["windowBounds"] as? [String: Double])
        let viewportBounds = try XCTUnwrap(payload["viewportBounds"] as? [String: Double])
        XCTAssertEqual(windowBounds["width"], Double(window.bounds.width))
        XCTAssertEqual(windowBounds["height"], Double(window.bounds.height))
        let measuredHost = sensor.convert(sensor.bounds, to: window)
        XCTAssertEqual(viewportBounds["x"], Double(measuredHost.minX))
        XCTAssertEqual(viewportBounds["y"], Double(measuredHost.minY))
        XCTAssertEqual(viewportBounds["width"], Double(measuredHost.width))
        XCTAssertNotEqual(windowBounds, viewportBounds)
    }

    /// A guide-only open before sensor attachment must not wait for another keyboard announcement.
    @MainActor
    func testLateKeyboardSensorPublishesOnlyItsOwnKeyWindowDockedGuide() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let previous = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 951, height: 669)
        let controller = UIViewController()
        window.rootViewController = controller
        window.makeKeyAndVisible()
        controller.view.frame = window.bounds
        defer {
            window.isHidden = true
            previous?.makeKey()
        }
        let viewport = UIView(frame: CGRect(x: 24, y: 10, width: 850, height: 420))
        controller.view.addSubview(viewport)
        let docked = CGRect(x: 95, y: 445, width: 850, height: 224)
        var guide = docked
        let keyboard = NavigationDockedKeyboard { root, owner in
            XCTAssertTrue(root === controller.view && owner === window)
            return guide
        }
        let sensor = NavigationGeometryView(frame: viewport.bounds, keyboard: keyboard)
        var snapshot: [AnyHashable: Any]?
        sensor.onGeometryChange = { snapshot = $0 }
        viewport.addSubview(sensor)
        let frame = try XCTUnwrap(snapshot?["dockedKeyboardFrame"] as? [String: Double])
        XCTAssertEqual(frame["x"], Double(docked.minX))
        XCTAssertEqual(frame["y"], Double(docked.minY))
        XCTAssertEqual(frame["height"], Double(docked.height))
        let unchangedViewport = snapshot?["viewportBounds"] as? [String: Double]
        XCTAssertEqual(unchangedViewport?["height"], 420)

        let center = NotificationCenter.default
        let undocked = CGRect(x: 100, y: 220, width: 400, height: 200)
        let nonDockingScreenFrame = window.convert(undocked, to: scene.screen.coordinateSpace)
        let frameInfo: [AnyHashable: Any] = [
            UIResponder.keyboardIsLocalUserInfoKey: true,
            UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: nonDockingScreenFrame),
        ]
        center.post(name: UIResponder.keyboardDidChangeFrameNotification, object: scene.screen, userInfo: frameInfo)
        let recovered = try XCTUnwrap(snapshot?["dockedKeyboardFrame"] as? [String: Double])
        XCTAssertEqual(recovered, frame, "An unusable screen projection does not suppress positive window-local proof")

        guide = undocked
        sensor.setNeedsLayout()
        sensor.layoutIfNeeded()
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "Undocked overlap never clips the composer")
        let bottom = controller.view.safeAreaInsets.bottom
        guide = CGRect(x: 0, y: window.bounds.maxY - bottom, width: 951, height: bottom)
        sensor.setNeedsLayout()
        sensor.layoutIfNeeded()
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "Home safe area is not the keyboard")

        guide = docked
        center.post(name: UIResponder.keyboardWillHideNotification, object: scene.screen,
                    userInfo: [UIResponder.keyboardIsLocalUserInfoKey: true])
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "A known dismissal beats a stale guide")
        center.post(name: UIResponder.keyboardDidChangeFrameNotification, object: scene.screen, userInfo: frameInfo)
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "A trailing undocked notification cannot revive the old guide")
        center.post(name: UIResponder.keyboardWillShowNotification, object: scene.screen, userInfo: frameInfo)
        XCTAssertEqual(snapshot?["dockedKeyboardFrame"] as? [String: Double], frame, "A fresh show may recover from the local guide")

        // A settled hide cannot suppress the next real guide-only open indefinitely.
        center.post(name: UIResponder.keyboardWillHideNotification, object: scene.screen,
                    userInfo: [UIResponder.keyboardIsLocalUserInfoKey: true])
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "The dismissal still beats its stale guide")
        guide = CGRect(x: 0, y: window.bounds.maxY - bottom, width: 951, height: bottom)
        sensor.setNeedsLayout()
        sensor.layoutIfNeeded()
        XCTAssertNil(snapshot?["dockedKeyboardFrame"], "A settled local hide is not docking")
        guide = docked.offsetBy(dx: 0, dy: -35).union(docked)
        sensor.setNeedsLayout()
        sensor.layoutIfNeeded()
        let reopened = try XCTUnwrap(snapshot?["dockedKeyboardFrame"] as? [String: Double])
        XCTAssertEqual(reopened["y"], Double(docked.minY - 35))
        XCTAssertEqual(snapshot?["viewportBounds"] as? [String: Double], unchangedViewport)

        // A partial dismissal can reverse without any empty guide sample or new notification.
        center.post(name: UIResponder.keyboardWillHideNotification, object: scene.screen)
        XCTAssertNil(keyboard.frame(in: window))
        guide = CGRect(x: docked.minX, y: docked.minY + 60, width: docked.width, height: docked.height - 60)
        XCTAssertNil(keyboard.frame(in: window), "A retreating guide is still dismissing")
        guide = docked
        sensor.setNeedsLayout()
        sensor.layoutIfNeeded()
        XCTAssertEqual(snapshot?["dockedKeyboardFrame"] as? [String: Double], frame, "A reversed dock must lift the composer again")

        let unrelated = UIWindow(windowScene: scene)
        XCTAssertNil(keyboard.frame(in: unrelated), "A foreign window cannot borrow guide evidence")
        sensor.removeFromSuperview()
        XCTAssertNil(keyboard.frame(in: window), "A detached publisher cannot retain overlap")
    }

    @MainActor
    func testBottomActionMetricsGrowWithAccessibilityText() throws {
        let action = try XCTUnwrap(NavigationActionDescriptor([
            "id": "page:save", "label": "Save", "testID": "save", "accessibilityLabel": "Save",
            "systemImageName": "checkmark", "showsTitleWithSystemImage": true, "titleBelowImage": true,
        ]))
        let standard = UITraitCollection(preferredContentSizeCategory: .large)
        let accessible = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        XCTAssertGreaterThan(NavigationTextMetrics.width(for: action, traits: accessible), NavigationTextMetrics.width(for: action, traits: standard))
        XCTAssertGreaterThan(NavigationTextMetrics.height(for: action, traits: accessible), NavigationTextMetrics.height(for: action, traits: standard))
    }

    /// A constrained page target grows vertically without shortening its Korean label.
    @MainActor
    func testConstrainedAccessibilityActionKeepsFullLabelAndIncreasesHeight() throws {
        let payload: [String: Any] = [
            "id": "page:add", "label": "증상 기록 추가", "testID": "add", "accessibilityLabel": "증상 기록 추가",
            "systemImageName": "plus", "showsTitleWithSystemImage": true, "titleBelowImage": true,
        ]
        let natural = try XCTUnwrap(NavigationActionDescriptor(payload))
        var constrainedPayload = payload
        constrainedPayload["layoutWidth"] = 120
        let constrained = try XCTUnwrap(NavigationActionDescriptor(constrainedPayload))
        let traits = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        XCTAssertGreaterThan(NavigationTextMetrics.width(for: natural, traits: traits), 120)
        XCTAssertGreaterThan(NavigationTextMetrics.height(for: constrained, traits: traits), NavigationTextMetrics.height(for: natural, traits: traits))
        let button = NavigationGlassButton.make(for: constrained, onAction: { _ in })
        let label = try XCTUnwrap(button.subviews.compactMap { $0 as? UIStackView }.first?.arrangedSubviews.compactMap { $0 as? UILabel }.first)
        XCTAssertEqual(label.text, "증상 기록 추가")
        XCTAssertEqual(label.numberOfLines, 0)
        XCTAssertEqual(button.accessibilityLabel, "증상 기록 추가")
    }

    @MainActor
    func testBackIsIconOnlyAndAccessibleInBottomAndRail() throws {
        let action = try XCTUnwrap(NavigationActionDescriptor([
            "id": "back", "label": "Back", "testID": "navigation-back", "accessibilityLabel": "Back",
        ]))
        let button = NavigationGlassButton.make(for: action, onAction: { _ in })
        let content = try XCTUnwrap(button.subviews.compactMap { $0 as? UIStackView }.first)
        let icon = try XCTUnwrap(content.arrangedSubviews.first as? UIImageView)
        let label = try XCTUnwrap(content.arrangedSubviews.last as? UILabel)
        XCTAssertEqual(content.axis, .vertical)
        XCTAssertNotNil(icon.image)
        XCTAssertEqual(label.text, "Back")
        XCTAssertTrue(label.isHidden)
        NavigationGlassButton.setUsesRightRail(true, for: action, button: button)
        XCTAssertTrue(label.isHidden)
        XCTAssertEqual(button.accessibilityLabel, "Back")
        NavigationGlassButton.setUsesRightRail(false, for: action, button: button)
        XCTAssertTrue(label.isHidden)
        let largeText = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        XCTAssertEqual(NavigationTextMetrics.width(for: action, traits: largeText), 48)
        XCTAssertEqual(NavigationTextMetrics.height(for: action, traits: largeText), 48)
    }

    @MainActor
    func testContractedViewportRefreshesBottomAnchoredNavigationWindowFrame() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        let controller = UIViewController()
        window.rootViewController = controller
        controller.view.frame = window.bounds
        window.isHidden = false
        defer { window.isHidden = true }

        let sensor = NavigationGeometryView(frame: controller.view.bounds)
        controller.view.addSubview(sensor)
        var published: [AnyHashable: Any]?
        sensor.onGeometryChange = { published = $0 }
        let ancestor = UIView(frame: controller.view.bounds)
        controller.view.addSubview(ancestor)
        let overlay = UIView()
        overlay.translatesAutoresizingMaskIntoConstraints = false
        ancestor.addSubview(overlay)
        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: ancestor.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: ancestor.trailingAnchor),
            overlay.bottomAnchor.constraint(equalTo: ancestor.bottomAnchor),
            overlay.heightAnchor.constraint(equalToConstant: 48),
        ])
        ancestor.layoutIfNeeded()
        let surface = NavigationGlassSurfaceView(frame: overlay.bounds)
        overlay.addSubview(surface)
        surface.actions = [
            ["id": "back", "label": "Back", "accessibilityLabel": "Back", "testID": "navigation-back"],
            ["id": "home", "label": "Home", "accessibilityLabel": "Home", "testID": "navigation-home"],
        ] as NSArray
        controller.view.layoutIfNeeded()
        let controls = try XCTUnwrap(surface.subviews.compactMap { $0 as? UIStackView }.first)
        let initial = controls.convert(controls.bounds, to: window)
        let initialPayload = try XCTUnwrap(published?["navigationFrame"] as? [String: Double])
        XCTAssertEqual(try XCTUnwrap(initialPayload["y"]), Double(initial.minY), accuracy: 0.5)
        let localBounds = controls.bounds

        // Match the observed KAV viewport contraction (874→546), then complete its layout.
        // The anchored overlay moves; the surface and controls are never forced dirty by the test.
        ancestor.frame.size.height = 546
        ancestor.setNeedsLayout()
        ancestor.layoutIfNeeded()
        let current = controls.convert(controls.bounds, to: window)
        XCTAssertEqual(controls.bounds, localBounds)
        XCTAssertEqual(current.minY, initial.minY - 328, accuracy: 0.5)
        let latest = try XCTUnwrap(published?["navigationFrame"] as? [String: Double])
        let diagnostic: [String: Any] = ["reported": latest, "actual": [
            "x": current.minX, "y": current.minY, "width": current.width, "height": current.height,
        ]]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: diagnostic), uniformTypeIdentifier: "public.json")
        attachment.name = "contracted-viewport-navigation-window-frames"
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertEqual(try XCTUnwrap(latest["x"]), Double(current.minX), accuracy: 0.5)
        XCTAssertEqual(try XCTUnwrap(latest["y"]), Double(current.minY), accuracy: 0.5)
        XCTAssertEqual(try XCTUnwrap(latest["width"]), Double(current.width), accuracy: 0.5)
        XCTAssertEqual(try XCTUnwrap(latest["height"]), Double(current.height), accuracy: 0.5)
    }
}
