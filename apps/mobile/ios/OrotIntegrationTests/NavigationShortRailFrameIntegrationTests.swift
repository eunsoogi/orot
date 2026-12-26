@testable import Orot
import UIKit
import XCTest

/// Keep the existing XCTest class so selected integration identifiers remain stable.
extension NavigationRailFrameIntegrationTests {
    @MainActor
    func testNativeSheetActionsKeepOriginalOrderAtEachCompleteShortTarget() throws {
        for names in [["cancel", "done"], ["close", "previous", "next"]] {
            let actions = names.compactMap { id in
                NavigationActionDescriptor(["id": id, "label": id, "accessibilityLabel": id, "testID": id])
            }
            for height: CGFloat in [44, 45, 47] {
                let clip = CGRect(x: 100, y: 10, width: 48, height: height)
                let plan = try XCTUnwrap(NavigationShortRailScrollView.plan(side: "right", clip: clip, actions: actions, owner: "native-owner"))
                XCTAssertEqual(plan["pages"] as? [[String]], names.map { [$0] })
                XCTAssertEqual(plan["owner"] as? String, "native-owner")
            }
            XCTAssertNil(NavigationShortRailScrollView.plan(side: "right", clip: CGRect(x: 100, y: 10, width: 48, height: 43), actions: actions, owner: "native-owner"))
        }
    }

    @MainActor
    func testShortRailUsesEachEntireDirectButtonInTheOwnedWindowClip() throws {
        let scene = try foregroundScene()
        let window = makeSceneWindow(in: scene, frame: CGRect(x: 0, y: 0, width: 951, height: 669))
        let controller = UIViewController()
        window.rootViewController = controller
        controller.view.frame = window.bounds
        window.isHidden = false
        defer { window.isHidden = true }

        let host = UIView(frame: CGRect(x: 24, y: 10, width: 843, height: 625))
        controller.view.addSubview(host)
        let surface = NavigationGlassSurfaceView(frame: CGRect(x: 783, y: 0, width: 60, height: 625))
        host.addSubview(surface)
        surface.layoutMode = "right"
        surface.railRightInset = 12
        surface.railAvailableHeight = 188
        surface.railTopInset = 128
        surface.railBottomInset = 12
        surface.railActionOwner = "current-test-portal"
        surface.isPageDock = true
        surface.actions = [
            ["id": "page:add", "label": "Add", "accessibilityLabel": "Add", "testID": "navigation-short-test-add"],
            ["id": "page:delete", "label": "Delete", "accessibilityLabel": "Delete", "testID": "navigation-short-test-delete",
             "destructive": true],
            ["id": "tab-overview", "label": "Overview", "accessibilityLabel": "Overview", "testID": "navigation-short-test-overview",
             "rootTab": true, "selected": true, "systemImageName": "square.grid.2x2"],
        ] as NSArray
        surface.scrollRailPlan = [
            "identity": "test-short-plan",
            "owner": "test-owner",
            "side": "right",
            "clip": ["x": 891, "y": 128, "width": 48, "height": 44],
            "pages": [["page:add"], ["page:delete"], ["tab-overview"]],
        ]
        surface.layoutIfNeeded()
        let scroll = surface.shortRail
        let clip = scroll.convert(scroll.bounds, to: window)
        XCTAssertEqual(clip, CGRect(x: 891, y: 128, width: 48, height: 44))
        XCTAssertTrue(surface.rootBar.isHidden)
        XCTAssertTrue(surface.innerActions.isHidden)
        XCTAssertEqual(scroll.contentSize.height, 132)
        let buttons = scroll.subviews.flatMap(\.subviews).compactMap { $0 as? UIButton }
        let add = try XCTUnwrap(buttons.first { $0.accessibilityIdentifier == "navigation-short-test-add" })
        let remove = try XCTUnwrap(buttons.first { $0.accessibilityIdentifier == "navigation-short-test-delete" })
        let tab = try XCTUnwrap(buttons.first { $0.accessibilityIdentifier == "navigation-short-test-overview" })
        XCTAssertEqual(add.bounds.size, CGSize(width: 48, height: 44))
        XCTAssertEqual(tab.bounds.size, CGSize(width: 48, height: 44))
        XCTAssertEqual(tab.constraints.first { $0.identifier == "navigation-control-height" }?.constant, 44)
        XCTAssertTrue(tab.accessibilityTraits.contains(.selected))
        XCTAssertTrue(window.hitTest(CGPoint(x: clip.midX, y: clip.midY), with: nil) === add)
        var invocations: [String] = []
        surface.onAction = { event in
            if let id = event?["id"] as? String {
                invocations.append(id)
            }
        }
        remove.sendActions(for: .touchUpInside)
        XCTAssertTrue(invocations.isEmpty)
        add.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:add"])
        XCTAssertTrue(scroll.accessibilityScroll(.down))
        XCTAssertTrue(window.hitTest(CGPoint(x: clip.midX, y: clip.midY), with: nil) === remove)
        add.sendActions(for: .touchUpInside)
        remove.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:add", "page:delete"])
        XCTAssertTrue(scroll.accessibilityScroll(.down))
        XCTAssertTrue(window.hitTest(CGPoint(x: clip.midX, y: clip.midY), with: nil) === tab)
        remove.sendActions(for: .touchUpInside)
        tab.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:add", "page:delete", "tab-overview"])
        surface.scrollRailPlan = [
            "identity": "test-short-plan-expanded",
            "owner": "test-owner",
            "side": "right",
            "clip": ["x": 891, "y": 128, "width": 48, "height": 51],
            "pages": [["page:add"], ["page:delete"], ["tab-overview"]],
        ]
        surface.layoutIfNeeded()
        let expanded = scroll.subviews.flatMap(\.subviews).compactMap { $0 as? UIButton }
        let expandedTab = try XCTUnwrap(expanded.first { $0.accessibilityIdentifier == "navigation-short-test-overview" })
        let expandedAdd = try XCTUnwrap(expanded.first { $0.accessibilityIdentifier == "navigation-short-test-add" })
        XCTAssertEqual(expandedTab.bounds.height, 51)
        XCTAssertEqual(expandedAdd.bounds.height, 48)
        surface.isHidden = true
        expandedTab.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations.count, 3)
    }

    @MainActor
    func testShortRailReportsActualPortalFitBeforeItCanReplaceTheEscape() throws {
        let scene = try foregroundScene()
        let window = makeSceneWindow(in: scene, frame: CGRect(x: 0, y: 0, width: 951, height: 669))
        let controller = UIViewController()
        window.rootViewController = controller
        window.isHidden = false
        defer { window.isHidden = true }

        let surface = NavigationGlassSurfaceView(frame: CGRect(x: 891, y: 0, width: 60, height: 669))
        controller.view.addSubview(surface)
        surface.layoutMode = "right"
        surface.railRightInset = 12
        surface.railAvailableHeight = 188
        surface.railActionOwner = "short-rail-owner"
        surface.actions = [
            ["id": "page:save", "label": "Save", "accessibilityLabel": "Save", "testID": "short-rail-save"],
        ] as NSArray
        surface.scrollRailPlan = [
            "identity": "same-short-plan",
            "owner": "test-owner",
            "side": "right",
            "clip": ["x": 891, "y": 128, "width": 48, "height": 44],
            "pages": [["page:save"]],
        ]
        var receipts: [[AnyHashable: Any]] = []
        var invocations: [String] = []
        surface.onShortRailMount = { event in
            if let event {
                receipts.append(event)
            }
        }
        surface.onAction = { event in
            if let id = event?["id"] as? String {
                invocations.append(id)
            }
        }
        func grant(_ granted: Bool) {
            surface.shortRailMountRequest = [
                "request": "current-window-request",
                "plan": "same-short-plan",
                "granted": granted,
            ]
            surface.layoutIfNeeded()
        }
        grant(false)
        XCTAssertEqual(receipts.last?["request"] as? String, "current-window-request")
        XCTAssertEqual(receipts.last?["plan"] as? String, "same-short-plan")
        XCTAssertEqual(receipts.last?["mounted"] as? Bool, true)
        XCTAssertTrue(surface.shortRail.isHidden)
        let save = try XCTUnwrap(surface.shortRail.subviews.flatMap(\.subviews).compactMap { $0 as? UIButton }.first)
        save.sendActions(for: .touchUpInside)
        XCTAssertTrue(invocations.isEmpty)

        grant(true)
        XCTAssertFalse(surface.shortRail.isHidden)
        save.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:save"])

        surface.railAvailableHeight = 150
        surface.layoutIfNeeded()
        XCTAssertTrue(surface.shortRail.isHidden)
        XCTAssertEqual(receipts.last?["mounted"] as? Bool, false)
        save.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:save"])

        grant(false)
        surface.railAvailableHeight = 188
        surface.layoutIfNeeded()
        XCTAssertTrue(surface.shortRail.isHidden)
        XCTAssertEqual(receipts.last?["mounted"] as? Bool, true)
        XCTAssertEqual(receipts.compactMap { $0["order"] as? Int }, [1, 2, 3])
        grant(true)
        XCTAssertFalse(surface.shortRail.isHidden)
        save.sendActions(for: .touchUpInside)
        XCTAssertEqual(invocations, ["page:save", "page:save"])
    }
}
