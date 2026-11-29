import UIKit

/// The direct Calendar collection owns gesture geometry and offset until the
/// fingers lift. Consumers receive one settled semantic event, never frames.
@MainActor
final class ScheduleTimelinePinchOwner: NSObject, UIGestureRecognizerDelegate {
    struct Settlement {
        let leadingWeek: Int
        let density: CGFloat
    }

    private struct Sample {
        let span: CGFloat
        let midpoint: CGFloat
    }

    private struct Session {
        let initialSpan: CGFloat
        let initialDensity: CGFloat
        let anchor: ScheduleTimelineLayout.Anchor
        let wasScrollEnabled: Bool
    }

    private weak var view: UICollectionView?
    private let geometry: ScheduleTimelineLayout
    private let headerInset: () -> CGFloat
    private let settled: (Settlement) -> Void
    private var session: Session?
    var isPinching: Bool {
        session != nil
    }

    private lazy var gesture: UIPinchGestureRecognizer = {
        let recognizer = UIPinchGestureRecognizer(target: self, action: #selector(handle))
        recognizer.delegate = self
        recognizer.cancelsTouchesInView = true
        return recognizer
    }()

    init(view: UICollectionView, geometry: ScheduleTimelineLayout, headerInset: @escaping () -> CGFloat, settled: @escaping (Settlement) -> Void) {
        precondition(view.collectionViewLayout === geometry)
        self.view = view
        self.geometry = geometry
        self.headerInset = headerInset
        self.settled = settled
        super.init()
        view.addGestureRecognizer(gesture)
    }

    /// Retire before route/window loss or replacing the collection. A cancelled
    /// route cannot publish an offset or a semantic selection.
    func detach() {
        if let view, let session {
            view.isScrollEnabled = session.wasScrollEnabled
        }
        session = nil
        view?.removeGestureRecognizer(gesture)
        view = nil
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let view, view.window?.isKeyWindow == true, view.isScrollEnabled,
              !view.isDecelerating, gestureRecognizer === gesture,
              verticalSample(in: view) != nil
        else { return false }
        return true
    }

    /// Do not take one-finger scrolling or the containing navigation
    /// controller's interactive Back recognizer as simultaneous ownership.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        gestureRecognizer === gesture && other === view?.panGestureRecognizer
    }

    private func verticalSample(in view: UICollectionView) -> Sample? {
        guard gesture.numberOfTouches == 2 else { return nil }
        let a = gesture.location(ofTouch: 0, in: view)
        let b = gesture.location(ofTouch: 1, in: view)
        let span = abs(a.y - b.y)
        let midpoint = ((a.y + b.y) / 2) - view.bounds.minY
        // Horizontal gestures are not Schedule density commands. Use the
        // original viewport, not scroll content coordinates, for anchoring.
        guard span.isFinite, midpoint.isFinite, span > abs(a.x - b.x),
              midpoint >= headerInset(), midpoint <= view.bounds.height
        else { return nil }
        return Sample(span: span, midpoint: midpoint)
    }

    @objc private func handle() {
        guard let view else { return }
        switch gesture.state {
        case .began:
            guard let sample = verticalSample(in: view),
                  let anchor = geometry.anchor(at: sample.midpoint)
            else { return }
            session = Session(initialSpan: sample.span, initialDensity: geometry.density, anchor: anchor,
                              wasScrollEnabled: view.isScrollEnabled)
            view.isScrollEnabled = false
        case .changed:
            guard let session, let sample = verticalSample(in: view) else { return }
            // Same sensitivity as current Schedule: 14 points of row growth
            // per 16 points of vertical finger-span movement.
            geometry.apply(density: session.initialDensity + (sample.span - session.initialSpan) / 16,
                           around: session.anchor, viewportY: sample.midpoint)
        case .ended, .cancelled, .failed:
            guard let session else { return }
            self.session = nil
            view.isScrollEnabled = session.wasScrollEnabled
            guard view.window?.isKeyWindow == true else { return }
            // Release keeps the last presented geometry. No synthetic scroll,
            // extra layout transaction, or recreated date/event cards.
            settled(Settlement(leadingWeek: geometry.index(at: view.contentOffset.y), density: geometry.density))
        default:
            break
        }
    }
}
