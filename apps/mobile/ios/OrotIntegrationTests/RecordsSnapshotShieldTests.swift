@testable import Orot
import UIKit
import XCTest

final class RecordsSnapshotShieldTests: XCTestCase {
    @MainActor
    func testExactWindowCoverSurvivesUntilCurrentPresentation() throws {
        let scene = try XCTUnwrap(
            UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .first { $0.activationState == .foregroundActive },
        )
        XCTAssertTrue(UIApplication.shared.isProtectedDataAvailable)
        assertForegroundBoundsCategories()
        let window = UIWindow(windowScene: scene)
        let neighbor = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 669)
        window.isHidden = false
        defer { window.isHidden = true }
        let owner = UIView(frame: window.bounds)
        let other = UIView(frame: window.bounds)
        window.addSubview(owner)
        neighbor.addSubview(other)
        let shield = RecordsSnapshotShield()

        shield.conceal(in: window, scene: scene)
        XCTAssertTrue(window.subviews.last === owner, "An unarmed window must not be covered.")
        XCTAssertNil(shield.arm(owner: other, in: window, scene: scene))
        var changes: [String] = []
        let old = try XCTUnwrap(shield.arm(owner: owner, in: window, scene: scene, coverChanged: { changes.append("\($0):\($1)") }))
        shield.conceal(in: neighbor, scene: scene)
        XCTAssertTrue(neighbor.subviews.last === other)

        shield.conceal(in: window, scene: scene)
        let cover = try XCTUnwrap(window.subviews.last)
        XCTAssertFalse(cover === owner)
        XCTAssertEqual(cover.frame, window.bounds)
        XCTAssertEqual(shield.diagnosticCoverState, .shownInWindow)
        window.isHidden = true
        XCTAssertEqual(shield.diagnosticCoverState, .attachedNotShown)
        window.isHidden = false
        XCTAssertTrue(cover.isOpaque && cover.isUserInteractionEnabled && cover.accessibilityViewIsModal)
        XCTAssertTrue(owner.accessibilityElementsHidden)
        XCTAssertEqual(cover.backgroundColor?.cgColor.alpha ?? 0, 1)
        let first = try XCTUnwrap(shield.coveredGeneration(for: owner))
        XCTAssertEqual(changes, ["\(first):false"])
        XCTAssertFalse(shield.acknowledgePresented(owner: owner, generation: old))
        XCTAssertFalse(shield.acknowledgePresented(owner: other, generation: first))
        let attemptedReplacement = UIView(frame: window.bounds)
        window.insertSubview(attemptedReplacement, belowSubview: cover)
        XCTAssertNil(shield.arm(owner: attemptedReplacement, in: window, scene: scene))
        attemptedReplacement.removeFromSuperview()
        XCTAssertTrue(window.subviews.last === cover)

        // Same window twice: a late acknowledgement from the preceding inactive epoch is stale.
        shield.conceal(in: window, scene: scene)
        let current = try XCTUnwrap(shield.coveredGeneration(for: owner))
        XCTAssertFalse(shield.acknowledgePresented(owner: owner, generation: first))
        XCTAssertTrue(shield.acknowledgePresented(owner: owner, generation: current))
        XCTAssertTrue(window.subviews.last === owner)
        XCTAssertFalse(owner.accessibilityElementsHidden)
        let changesBeforeSuspension = changes
        for _ in 0 ..< 2 {
            shield.sceneSuspended(in: window, scene: scene)
            XCTAssertNil(shield.coveredGeneration(for: owner))
            XCTAssertTrue(window.subviews.last === owner)
            XCTAssertFalse(owner.accessibilityElementsHidden)
            XCTAssertEqual(changes, changesBeforeSuspension)
        }
        shield.sceneResumed(in: window, scene: scene)
        XCTAssertTrue(window.subviews.last === owner)
        XCTAssertFalse(owner.accessibilityElementsHidden)
        shield.sceneSuspended(in: window, scene: scene)
        shield.protectionWillLock(in: window, scene: scene)
        let lockCover = try XCTUnwrap(window.subviews.last)
        XCTAssertFalse(lockCover === owner)
        XCTAssertTrue(lockCover.isOpaque && lockCover.isUserInteractionEnabled)
        XCTAssertTrue(owner.accessibilityElementsHidden)
        let locked = try XCTUnwrap(shield.coveredGeneration(for: owner))
        XCTAssertFalse(shield.acknowledgePresented(owner: owner, generation: locked))
        shield.protectionDidUnlock(in: window, scene: scene)
        XCTAssertTrue(window.subviews.last === lockCover)
        shield.sceneResumed(in: window, scene: scene)
        XCTAssertTrue(owner.subviews.last === lockCover)
        XCTAssertTrue(owner.accessibilityElementsHidden)
        XCTAssertTrue(shield.hasLocalCover(for: owner))
        XCTAssertEqual(shield.diagnosticCoverState, .shownInOwner)
        owner.isHidden = true
        XCTAssertEqual(shield.diagnosticCoverState, .attachedNotShown)
        owner.isHidden = false
        XCTAssertTrue(changes.contains("\(locked):true"))
        XCTAssertFalse(shield.acknowledgePresented(owner: owner, generation: current))
        XCTAssertTrue(shield.acknowledgePresented(owner: owner, generation: locked))
        XCTAssertEqual(shield.diagnosticCoverState, .absent)
        shield.sceneSuspended(in: window, scene: scene)
        owner.removeFromSuperview()
        shield.ownerDetached(owner)
        XCTAssertTrue(window.subviews.isEmpty)
        shield.sceneResumed(in: window, scene: scene)
        XCTAssertTrue(window.subviews.isEmpty)
        shield.disconnect(scene)
        shield.conceal(in: window, scene: scene)
        XCTAssertTrue(window.subviews.isEmpty)
        try assertAppointmentOwnersDoNotOverrideEachOtherOrRetainedRecords()
        try assertRetainedNativeOwnerDoesNotRearm(in: scene)
    }
    @MainActor
    func testOnlySameUncoveredWindowCanResumeParkedAppointmentOwner() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive })
        let delegate = try XCTUnwrap(scene.delegate as? SceneDelegate)
        let host = try XCTUnwrap(delegate.window)
        let neighbor = UIWindow(windowScene: scene)
        for change in ["same", "early", "lock", "replacement", "covered"] {
            let view = AppointmentPreparationSnapshotSurface()
            view.retireOnWindowRebind = true
            view.parkOnSameWindowDetach = true
            var events: [String] = []
            view.onRecordsCoverage = {
                if let kind = $0?["kind"] as? String {
                    events.append(kind)
                }
            }
            host.addSubview(view)
            defer { view.removeFromSuperview() }
            XCTAssertFalse(view.isHidden)
            let shield = delegate.appointmentSnapshotShields.shield(for: view)
            if change == "covered" {
                shield.conceal(in: host, scene: scene)
            }
            if change == "early" { shield.sceneSuspended(in: host, scene: scene) }
            view.removeFromSuperview()
            XCTAssertTrue(view.isHidden)
            if change == "same" || change == "lock" {
                shield.sceneSuspended(in: host, scene: scene)
                if change == "lock" {
                    shield.protectionWillLock(in: host, scene: scene)
                    shield.protectionDidUnlock(in: host, scene: scene)
                }
                shield.sceneResumed(in: host, scene: scene)
            }
            (change == "replacement" ? neighbor : host).addSubview(view)
            if change == "early" {
                XCTAssertTrue(view.isHidden)
                XCTAssertFalse(events.contains("detached"))
                shield.sceneResumed(in: host, scene: scene)
                view.setNeedsLayout()
                view.layoutIfNeeded()
            }
            let retained = change == "same" || change == "early"
            XCTAssertEqual(view.isHidden, !retained, change)
            XCTAssertEqual(events.contains("detached"), !retained, change)
            XCTAssertEqual(shield.diagnosticCoverState, .absent)
        }
    }
    @MainActor
    private func assertRetainedNativeOwnerDoesNotRearm(in scene: UIWindowScene) throws {
        let delegate = try XCTUnwrap(scene.delegate as? SceneDelegate)
        let host = try XCTUnwrap(delegate.window)
        let owner = AppointmentPreparationSnapshotSurface()
        owner.retireOnWindowRebind = true
        var coverage: [String] = []
        owner.onRecordsCoverage = { event in
            if let kind = event?["kind"] as? String {
                coverage.append(kind)
            }
        }
        host.addSubview(owner)
        XCTAssertFalse(owner.isHidden)
        XCTAssertEqual(coverage.last, "bound")
        owner.removeFromSuperview()
        XCTAssertTrue(owner.isHidden)
        XCTAssertTrue(owner.accessibilityElementsHidden)
        XCTAssertEqual(coverage.last, "detached")
        host.addSubview(owner)
        defer { owner.removeFromSuperview() }
        owner.presentationGeneration = 1
        owner.layoutIfNeeded()
        XCTAssertTrue(owner.isHidden)
        XCTAssertTrue(owner.accessibilityElementsHidden)
        XCTAssertEqual(coverage, ["bound", "detached"])
    }
    @MainActor
    private func assertForegroundBoundsCategories() {
        let positive = CGRect(x: 0, y: 0, width: 402, height: 669)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(nil, attached: false), .missing)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(positive, attached: false), .detached)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(.zero, attached: true), .collapsed)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(CGRect(x: 0, y: 0, width: 402, height: 0), attached: true), .collapsed)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 669), attached: true), .invalid)
        XCTAssertEqual(NativeForegroundDiagnostics.boundsState(positive, attached: true), .positive)
        let view = UIView()
        XCTAssertEqual(NativeForegroundDiagnostics.modelVisibility(view), .shown)
        view.alpha = 0
        XCTAssertEqual(NativeForegroundDiagnostics.modelVisibility(view), .transparent)
        view.isHidden = true
        XCTAssertEqual(NativeForegroundDiagnostics.modelVisibility(view), .hidden)
        let layer = CALayer()
        XCTAssertEqual(NativeForegroundDiagnostics.visibility(nil), .missing)
        XCTAssertEqual(NativeForegroundDiagnostics.visibility(layer), .shown)
        layer.opacity = 0
        XCTAssertEqual(NativeForegroundDiagnostics.visibility(layer), .transparent)
        layer.isHidden = true
        XCTAssertEqual(NativeForegroundDiagnostics.visibility(layer), .hidden)
    }
    @MainActor
    private func assertAppointmentOwnersDoNotOverrideEachOtherOrRetainedRecords() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let window = UIWindow(windowScene: scene)
        let recordsOwner = UIView(frame: window.bounds)
        let first = UIView(frame: window.bounds)
        let second = UIView(frame: window.bounds)
        for owner in [recordsOwner, first, second] {
            window.addSubview(owner)
        }
        let records = RecordsSnapshotShield()
        let registry = AppointmentSnapshotShields()
        let one = registry.shield(for: first)
        let two = registry.shield(for: second)
        let initial = try XCTUnwrap(one.arm(owner: first, in: window, scene: scene))
        XCTAssertNotNil(two.arm(owner: second, in: window, scene: scene))
        XCTAssertNotNil(records.arm(owner: recordsOwner, in: window, scene: scene))
        XCTAssertTrue(registry.shield(for: first) === one)
        XCTAssertFalse(one === two)
        registry.apply { $0.sceneSuspended(in: window, scene: scene) }
        XCTAssertTrue(first.subviews.isEmpty && second.subviews.isEmpty)
        XCTAssertTrue(window.subviews.last === second)
        registry.apply { $0.sceneResumed(in: window, scene: scene) }
        XCTAssertTrue(first.subviews.isEmpty && second.subviews.isEmpty)
        registry.apply { $0.sceneSuspended(in: window, scene: scene) }
        registry.apply { $0.protectionWillLock(in: window, scene: scene) }
        let current = try XCTUnwrap(one.coveredGeneration(for: first))
        XCTAssertTrue(one.hasLocalCover(for: first) && two.hasLocalCover(for: second))
        XCTAssertFalse(one.mayPresentLocalCover(for: first))
        XCTAssertTrue(window.subviews.last === second)
        XCTAssertNil(records.coveredGeneration(for: recordsOwner))
        registry.apply { $0.protectionDidUnlock(in: window, scene: scene) }
        XCTAssertFalse(one.mayPresentLocalCover(for: first))
        XCTAssertFalse(one.acknowledgePresented(owner: first, generation: current))
        registry.apply { $0.sceneResumed(in: window, scene: scene) }
        XCTAssertTrue(one.mayPresentLocalCover(for: first))
        XCTAssertFalse(one.acknowledgePresented(owner: first, generation: initial))
        XCTAssertFalse(one.acknowledgePresented(owner: second, generation: current))
        XCTAssertTrue(one.acknowledgePresented(owner: first, generation: current))
        XCTAssertTrue(first.subviews.isEmpty)
        XCTAssertTrue(two.hasLocalCover(for: second))
    }
}
