import React
import UIKit

/// One native view owns the same React list hierarchy. It never adds a second scroll host.
@objc(RecordsSnapshotSurface)
class RecordsSnapshotSurface: RCTView {
    var isAppointmentPreparation: Bool {
        false
    }

    @objc var onRecordsCoverage: RCTDirectEventBlock? {
        didSet {
            if let retiredWindowGeneration {
                publishDetached(retiredWindowGeneration)
                return
            }
            publishBound()
            publishCoveredGeneration()
        }
    }

    @objc var presentationGeneration: NSNumber? {
        didSet { setNeedsLayout() }
    }

    /// A retained protected view may not paint in any window after its first detach.
    @objc var retireOnWindowRebind = false

    // Only the Overview saved preview retains the same data owner across tabs.
    @objc var parkOnSameWindowDetach = false
    private var parkedGeneration: Int?

    private var retiredWindowGeneration: Int?
    private weak var shield: RecordsSnapshotShield?
    private weak var attachedWindow: UIWindow?
    private var activeObserver: NSObjectProtocol?
    private var lastCoverage: String?
    private var boundGeneration: Int?

    override func didMoveToWindow() {
        super.didMoveToWindow()
        stopObserving()
        if let parked = parkedGeneration {
            guard let window else { return }
            parkedGeneration = nil
            if parkOnSameWindowDetach, attachedWindow === window,
               let scene = window.windowScene,
               let delegate = scene.delegate as? SceneDelegate,
               delegate.window === window,
               shield?.resumeParkedOwner(self, generation: parked) == true
            {
                isHidden = false
                observe(scene)
                return
            }
            // Even a return to the same window can fail its protection proof.
            retireWindowBinding()
        } else if parkOnSameWindowDetach, window == nil,
                  let previous = attachedWindow,
                  let stamp = shield?.parkUncoveredOwner(self, in: previous)
        {
            parkedGeneration = stamp
            isHidden = true
            return
        }
        if attachedWindow !== window || (retireOnWindowRebind && window == nil && boundGeneration != nil) {
            retireWindowBinding()
        }
        guard retiredWindowGeneration == nil, let scene = window?.windowScene else {
            isHidden = true
            return
        }
        observe(scene)
        attachIfCurrent()
    }

    private func retireWindowBinding() {
        shield?.ownerDetached(self)
        if let boundGeneration {
            if retireOnWindowRebind {
                retiredWindowGeneration = boundGeneration
                isHidden = true
                accessibilityElementsHidden = true
            }
            publishDetached(boundGeneration)
        }
        shield = nil
        attachedWindow = nil
        lastCoverage = nil
        boundGeneration = nil
    }

    private func observe(_ scene: UIWindowScene) {
        activeObserver = NotificationCenter.default.addObserver(
            forName: UIScene.didActivateNotification,
            object: scene,
            queue: .main,
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.attachIfCurrent()
                self?.publishCoveredGeneration()
                self?.setNeedsLayout()
            }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        shield?.keepLocalCoverInFront(of: self)
        attachIfCurrent()
        guard !isHidden, let value = presentationGeneration,
              value.intValue > 0, Double(value.intValue) == value.doubleValue
        else { return }
        _ = shield?.acknowledgePresented(owner: self, generation: value.intValue)
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if !isHidden, bounds.contains(point), shield?.hasLocalCover(for: self) == true {
            return self
        }
        return super.hitTest(point, with: event)
    }

    private func attachIfCurrent() {
        guard retiredWindowGeneration == nil, parkedGeneration == nil, shield == nil else { return }
        guard let window, let scene = window.windowScene,
              let delegate = scene.delegate as? SceneDelegate,
              delegate.window === window
        else {
            isHidden = true
            return
        }
        let candidate = isAppointmentPreparation
            ? delegate.appointmentSnapshotShields.shield(for: self)
            : delegate.recordsSnapshotShield
        guard let generation = candidate.arm(
            owner: self,
            in: window,
            scene: scene,
            coverChanged: { [weak self] epoch, local in self?.publish(epoch, local: local) },
        )
        else {
            isHidden = true
            return
        }
        shield = candidate
        attachedWindow = window
        boundGeneration = generation
        isHidden = false
        publishBound()
        publishCoveredGeneration()
    }

    private func publishCoveredGeneration() {
        if let generation = shield?.coveredGeneration(for: self) {
            publish(generation, local: shield?.mayPresentLocalCover(for: self) == true)
        }
    }

    private func publishDetached(_ generation: Int) {
        onRecordsCoverage?(["kind": "detached", "generation": generation])
    }

    private func publishBound() {
        if let boundGeneration {
            onRecordsCoverage?(["kind": "bound", "generation": boundGeneration])
        }
    }

    private func publish(_ generation: Int, local: Bool) {
        let kind = local ? "localized" : "covered"
        let stamp = "\(kind):\(generation)"
        guard stamp != lastCoverage, let onRecordsCoverage else { return }
        lastCoverage = stamp
        if !local {
            presentationGeneration = nil
        }
        onRecordsCoverage(["kind": kind, "generation": generation])
    }

    private func stopObserving() {
        if let activeObserver {
            NotificationCenter.default.removeObserver(activeObserver)
        }
        activeObserver = nil
    }
}

@objc(RecordsSnapshotSurfaceManager)
final class RecordsSnapshotSurfaceManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        RecordsSnapshotSurface()
    }
}

final class AppointmentPreparationSnapshotSurface: RecordsSnapshotSurface {
    override var isAppointmentPreparation: Bool {
        true
    }
}

@objc(AppointmentPreparationSnapshotSurfaceManager)
final class AppointmentPreparationSnapshotSurfaceManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        AppointmentPreparationSnapshotSurface()
    }
}

/// Preparation may be pushed above a retained Records route or another preparation.
@MainActor
final class AppointmentSnapshotShields {
    private let owners = NSMapTable<UIView, RecordsSnapshotShield>.weakToStrongObjects()

    func shield(for owner: UIView) -> RecordsSnapshotShield {
        if let existing = owners.object(forKey: owner) {
            return existing
        }
        let shield = RecordsSnapshotShield(localOnly: true)
        owners.setObject(shield, forKey: owner)
        return shield
    }

    func apply(_ action: (RecordsSnapshotShield) -> Void) {
        for shield in owners.objectEnumerator()?.allObjects ?? [] {
            if let shield = shield as? RecordsSnapshotShield {
                action(shield)
            }
        }
    }
}
