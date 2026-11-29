import UIKit

/// Owns the UIKit collection. The React sibling still owns the pinned material and event sheet.
@MainActor
@objc(OrotScheduleTimelineView)
public final class ScheduleTimelineView: UIView {
    let geometry = ScheduleTimelineLayout()
    lazy var list = UICollectionView(frame: .zero, collectionViewLayout: geometry)
    var pinch: ScheduleTimelinePinchOwner?
    lazy var observesInitialTouch: UILongPressGestureRecognizer = {
        let gesture = UILongPressGestureRecognizer(target: self, action: #selector(initialTouch))
        gesture.minimumPressDuration = 0
        gesture.cancelsTouchesInView = false
        gesture.delaysTouchesBegan = false
        gesture.delegate = self
        return gesture
    }()

    @objc public var eventSink: ((String, NSDictionary) -> Void)?

    var presentation: ScheduleTimelinePresentation?
    var days: [String: ScheduleTimelinePresentation.Day] = [:]
    private var acceptedRevision: Int32 = 0
    private var pending: ScheduleTimelinePresentation?
    private weak var previousWindow: UIWindow?
    private var hasAttached = false
    private var activeForRoute = false
    var sessionRevision: Int32 = 0
    var lastCivilViewport: (session: Int32, week: Int, density: CGFloat)?
    private var retiredSessionRevision: Int32 = 0
    var sourceOwner: String?
    var publishedSourceOwner: String?
    var sceneParked = false
    private var dataObserver: ScheduleTimelineStoreObserver?
    var protectionPending = false
    var touched = false
    var entryWeek: Int?
    var placedEntryWeek: Int?
    var headerInset: CGFloat = 0
    private var bottomInset: CGFloat = 0
    private var gutter: CGFloat = 0

    override public init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(list)
        list.backgroundColor = .clear
        list.isScrollEnabled = false
        // Keep the stock physical-right scrollbar. Date columns mirror within each row.
        list.semanticContentAttribute = .forceLeftToRight
        list.contentInsetAdjustmentBehavior = .never
        list.register(ScheduleTimelineCell.self, forCellWithReuseIdentifier: "week")
        list.dataSource = self
        list.delegate = self
        list.addGestureRecognizer(observesInitialTouch)
        dataObserver = ScheduleTimelineStoreObserver { [weak self] in self?.nativeSourceChanged() }
        geometry.viewportGeometryChanged = { [weak self] in self?.resizeVisibleCells() }
        NotificationCenter.default.addObserver(self, selector: #selector(protectionLost),
                                               name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(protectionRestored),
                                               name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(sceneSuspended(_:)),
                                               name: UIScene.willDeactivateNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(sceneActive(_:)),
                                               name: UIScene.didActivateNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(windowBecameKey(_:)),
                                               name: UIWindow.didBecomeKeyNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(windowResignedKey(_:)),
                                               name: UIWindow.didResignKeyNotification, object: nil)
    }

    required init?(coder _: NSCoder) {
        nil
    }

    override public func didMoveToWindow() {
        super.didMoveToWindow()
        if hasAttached, previousWindow !== window {
            retire()
        }
        if let window {
            hasAttached = true
            previousWindow = window
            installPendingIfCurrent()
        }
    }

    override public func layoutSubviews() {
        super.layoutSubviews()
        list.frame = bounds
        placeEntryIfNeeded()
    }

    @objc(applyPresentation:active:sessionRevision:initialWeek:headerInset:bottomInset:trailingGutter:)
    public func applyPresentation(_ raw: String, active: Bool, sessionRevision: Int32, initialWeek: Int32,
                                  headerInset: Double, bottomInset: Double, trailingGutter: Double)
    {
        guard active else {
            if sessionRevision >= self.sessionRevision {
                retire()
            }
            return
        }
        guard sessionRevision > retiredSessionRevision, sessionRevision >= self.sessionRevision,
              (0 ..< ScheduleTimelineCalendar.weekCount).contains(Int(initialWeek)),
              let header = checkedInset(headerInset), let bottom = checkedInset(bottomInset),
              let trailing = checkedInset(trailingGutter),
              !sceneParked, !protectionPending, UIApplication.shared.isProtectedDataAvailable,
              !hasAttached || window?.windowScene?.activationState == .foregroundActive
        else { return }
        if self.sessionRevision != sessionRevision {
            retireDataSource()
        }
        self.sessionRevision = sessionRevision
        activeForRoute = true
        self.headerInset = header
        self.bottomInset = bottom
        gutter = trailing
        if !touched, placedEntryWeek != Int(initialWeek) {
            entryWeek = Int(initialWeek)
        }
        if !raw.isEmpty, let decoded = ScheduleTimelinePresentation.decode(raw) {
            if decoded.revision > acceptedRevision, decoded.revision >= (pending?.revision ?? 0) {
                pending = decoded
            }
        } else {
            retirePreparedDays()
        }
        installPendingIfCurrent()
    }

    private func checkedInset(_ value: Double) -> CGFloat? {
        (0 ... 4096).contains(value) ? CGFloat(value) : nil
    }

    var isCurrentWindow: Bool {
        activeForRoute && !sceneParked && !protectionPending && window?.isKeyWindow == true
            && window?.windowScene?.activationState == .foregroundActive
            && UIApplication.shared.isProtectedDataAvailable
    }

    func installPendingIfCurrent() {
        guard isCurrentWindow else { return }
        list.isScrollEnabled = pinch?.isPinching != true
        if let sourceOwner {
            if !timelineReadPermitted
                || !ScheduleTimelineReadAuthority.shared.resume(sourceOwner)
            {
                retireDataSource()
            } else if let presentation, !admits(presentation) {
                retirePreparedDays()
            }
        }
        ensureDataSource()
        if let pending, admits(pending) {
            presentation = pending
            self.pending = nil
            acceptedRevision = pending.revision
            days = Dictionary(uniqueKeysWithValues: pending.days.map { ($0.date, $0) })
            refreshVisibleCells()
        } else if pending != nil {
            retirePreparedDays()
        }
        let oldInsets = list.contentInset
        let newInsets = UIEdgeInsets(top: headerInset, left: 0, bottom: bottomInset, right: 0)
        let anchor = geometry.anchor(at: oldInsets.top)
        if oldInsets != newInsets {
            list.contentInset = newInsets
            list.verticalScrollIndicatorInsets = newInsets
        }
        let base = CGFloat(presentation?.weekHeightBase ?? Double(geometry.baseHeight))
        let caption = CGFloat(presentation?.captionHeight ?? Double(geometry.caption))
        let density = touched ? nil : presentation?.initialDensity.map { CGFloat($0) }
        if oldInsets != newInsets || geometry.baseHeight != base || geometry.caption != caption || geometry.trailingGutter != gutter
            || density.map({ $0 != geometry.density }) == true
        {
            geometry.update(baseHeight: base, caption: caption, density: density, trailingGutter: gutter,
                            anchor: anchor, viewportY: headerInset)
        }
        if pinch == nil {
            pinch = ScheduleTimelinePinchOwner(view: list, geometry: geometry, headerInset: { [weak self] in self?.headerInset ?? 0 }) { [weak self] _ in
                self?.viewportSettled()
            }
        }
        placeEntryIfNeeded()
    }

    private func placeEntryIfNeeded() {
        guard let entryWeek, list.bounds.width > 0, list.bounds.height > 0 else { return }
        list.layoutIfNeeded()
        guard list.contentSize.height > list.bounds.height else { return }
        self.entryWeek = nil
        placedEntryWeek = entryWeek
        let target = geometry.top(entryWeek) - headerInset
        list.setContentOffset(CGPoint(x: 0, y: target), animated: false)
        queueInitialViewport(entryWeek, target: target)
    }

    /// Ordinary inactivity never consumes a route session or clears its painted
    /// cells. Uncommitted packets cannot be installed after the transition.
    func park() {
        sceneParked = true
        pending = nil
        if let sourceOwner {
            ScheduleTimelineReadAuthority.shared.park(sourceOwner)
        }
        pinch?.detach()
        pinch = nil
        list.isScrollEnabled = false
    }

    func resumeIfCurrent() {
        guard window?.isKeyWindow == true, window?.windowScene?.activationState == .foregroundActive,
              UIApplication.shared.isProtectedDataAvailable, !protectionPending else { return }
        sceneParked = false
        installPendingIfCurrent()
    }

    func retire() {
        activeForRoute = false
        retiredSessionRevision = max(retiredSessionRevision, sessionRevision)
        entryWeek = nil
        retireDataSource()
        pinch?.detach()
        pinch = nil
        list.isScrollEnabled = false
    }

    func retirePreparedDays() {
        let hadPresentation = presentation != nil
        presentation = nil
        if let pending {
            acceptedRevision = max(acceptedRevision, pending.revision)
        }
        pending = nil
        days.removeAll()
        if hadPresentation {
            refreshVisibleCells()
        }
    }
}
