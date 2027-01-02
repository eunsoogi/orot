import React
import UIKit

@objc(NavigationGeometryViewManager)
final class NavigationGeometryViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        NavigationGeometryView(frame: .zero)
    }
}

/// The same native sensor in a local-only mode: no keyboard observer, hinge,
/// system-sheet marker, window notifications or window geometry events.
@objc(NavigationLocalSurfaceViewManager)
final class NavigationLocalSurfaceViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        NavigationGeometryView(frame: .zero, keyboard: nil)
    }
}

/// Local provider geometry belongs to the existing sensor, not the window rail.
/// It is a separate event so local moves cannot renew a window action lease.
@MainActor
final class NavigationLocalSurfaceObservation {
    private static var nextGeneration: UInt64 = 0
    private weak var window: UIWindow?
    private weak var parent: UIView?
    private weak var controller: UIViewController?
    private var generation: UInt64?
    private var delivery = NavigationLocalSurfaceDelivery()
    private var listener: RCTDirectEventBlock?

    func listenerChanged(_ view: UIView, send: RCTDirectEventBlock?, previous: RCTDirectEventBlock?) {
        if let send {
            observe(view, send: send)
        } else {
            detach(previous)
        }
    }

    func observe(_ view: UIView, send: RCTDirectEventBlock?) {
        guard let nextWindow = view.window, let nextParent = view.superview,
              let nextController = owningController(view),
              let controllerView = nextController.viewIfLoaded,
              controllerView.window === nextWindow,
              view.bounds.width > 0, view.bounds.height > 0
        else {
            detach(send)
            return
        }
        if generation == nil || window !== nextWindow || parent !== nextParent || controller !== nextController {
            detach(send)
            Self.nextGeneration += 1
            generation = Self.nextGeneration
            window = nextWindow
            parent = nextParent
            controller = nextController
        }
        guard let generation, let send else { return }
        listener = send
        let frame = view.convert(view.bounds, to: controllerView)
        let insets = view.safeAreaInsets
        guard [frame.minX, frame.minY, frame.width, frame.height, insets.top,
               insets.right, insets.bottom, insets.left].allSatisfy(\.isFinite),
            frame.width > 0, frame.height > 0,
            [insets.top, insets.right, insets.bottom, insets.left].allSatisfy({ $0 >= 0 })
        else {
            detach(send)
            return
        }
        let reading: [String: Any] = [
            "generation": generation, "frame": rectPayload(frame), "insets": insetsPayload(insets),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: reading, options: [.sortedKeys]) else { return }
        if let revision = delivery.revision(for: data) {
            send(reading.merging(["revision": revision]) { _, new in new })
        }
        queueReplay(view, generation: generation)
    }

    /// The legacy direct event can arrive before React installs its listener.
    /// Give this exact attachment/listener one next-main-turn receipt, not a poll.
    private func queueReplay(_ view: UIView, generation: UInt64) {
        guard delivery.reserveReplay() else { return }
        DispatchQueue.main.async { [weak self, weak view] in
            guard let self, let view, self.generation == generation,
                  let listener, let window, view.window === window,
                  let parent, view.superview === parent,
                  let controller, owningController(view) === controller,
                  controller.viewIfLoaded?.window === window,
                  view.bounds.width > 0, view.bounds.height > 0
            else { return }
            guard let receipt = delivery.takeReplay(),
                  let reading = (try? JSONSerialization.jsonObject(with: receipt.data)) as? [String: Any]
            else { return }
            listener(reading.merging(["revision": receipt.revision]) { _, new in new })
        }
    }

    func detach(_ send: RCTDirectEventBlock?) {
        if let generation {
            send?(["generation": generation, "revision": delivery.lastRevision + 1, "detached": true])
        }
        listener = nil
        generation = nil
        window = nil
        parent = nil
        controller = nil
        delivery = NavigationLocalSurfaceDelivery()
    }

    private func owningController(_ view: UIView) -> UIViewController? {
        var responder: UIResponder? = view.next
        while let current = responder {
            if let owner = current as? UIViewController {
                return owner
            }
            responder = current.next
        }
        return nil
    }
}

/// Receipt identity belongs to the sample, not to an attempt to deliver it.
struct NavigationLocalSurfaceDelivery {
    private var lastData: Data?
    private(set) var lastRevision: UInt64 = 0
    private var reservedReplay = false
    private var deliveredReplay = false

    mutating func reserveReplay() -> Bool {
        guard lastRevision > 0, !reservedReplay else { return false }
        reservedReplay = true
        return true
    }

    mutating func takeReplay() -> (data: Data, revision: UInt64)? {
        guard reservedReplay, !deliveredReplay, let lastData else { return nil }
        deliveredReplay = true
        return (lastData, lastRevision)
    }

    mutating func revision(for data: Data) -> UInt64? {
        guard lastRevision == 0 || data != lastData else { return nil }
        lastData = data
        lastRevision += 1
        return lastRevision
    }
}

func rectPayload(_ rect: CGRect) -> [String: Double] {
    [
        "x": Double(rect.minX),
        "y": Double(rect.minY),
        "width": Double(rect.width),
        "height": Double(rect.height),
    ]
}

func insetsPayload(_ insets: UIEdgeInsets) -> [String: Double] {
    [
        "top": Double(insets.top),
        "right": Double(insets.right),
        "bottom": Double(insets.bottom),
        "left": Double(insets.left),
    ]
}
