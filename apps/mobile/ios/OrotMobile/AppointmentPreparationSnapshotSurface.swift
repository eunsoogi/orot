import React
import UIKit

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
