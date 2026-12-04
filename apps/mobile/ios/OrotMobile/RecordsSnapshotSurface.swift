import React
import UIKit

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

    @objc var diagnosticPaintToken: NSNumber? {
        didSet { setNeedsLayout() }
    }

    private var reportedDiagnosticPaint: Int?
    @objc var retireOnWindowRebind = false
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
        if parkedGeneration != nil {
            guard let window else { return }
            if let scene = window.windowScene {
                observe(scene)
            }
            if reconcileParkedWindow() {
                return
            }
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

    private func reconcileParkedWindow() -> Bool {
        guard let parked = parkedGeneration else { return false }
        guard let window else { return true }
        guard parkOnSameWindowDetach, attachedWindow === window,
              let scene = window.windowScene,
              let delegate = scene.delegate as? SceneDelegate,
              delegate.window === window,
              let shield
        else {
            retireWindowBinding()
            return false
        }
        switch shield.resumeParkedOwner(self, generation: parked) {
        case .waitingForActivation:
            isHidden = true
            return true
        case .resumed:
            parkedGeneration = nil
            isHidden = false
            return true
        case .retired:
            retireWindowBinding()
            return false
        }
    }

    private func retireWindowBinding() {
        parkedGeneration = nil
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
                _ = self?.reconcileParkedWindow()
                self?.attachIfCurrent()
                self?.publishCoveredGeneration()
                self?.setNeedsLayout()
            }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        _ = reconcileParkedWindow()
        shield?.keepLocalCoverInFront(of: self)
        attachIfCurrent()
        guard !isHidden else { return }
        if let value = presentationGeneration,
           value.intValue > 0, Double(value.intValue) == value.doubleValue {
            _ = shield?.acknowledgePresented(owner: self, generation: value.intValue)
        }
        if !isAppointmentPreparation, ProcessDiagnosticWitness.current != nil,
           let token = diagnosticPaintToken?.intValue, token > 0,
           token != reportedDiagnosticPaint,
           shield?.isUncoveredPresentation(owner: self) == true,
           let onRecordsCoverage {
            reportedDiagnosticPaint = token
            onRecordsCoverage(["kind": "diagnostic_presented", "generation": token])
        }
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
        for case let shield as RecordsSnapshotShield in owners.objectEnumerator()?.allObjects ?? [] {
            action(shield)
        }
    }
}
