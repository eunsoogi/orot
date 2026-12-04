import UIKit

/// Native scene and gesture ownership does not depend on populated date rows.
extension ScheduleTimelineView: UICollectionViewDelegate, UIGestureRecognizerDelegate {
    @objc func sceneSuspended(_ note: Notification) {
        if let scene = window?.windowScene, note.object as? UIWindowScene === scene {
            park()
        }
    }

    @objc func sceneActive(_ note: Notification) {
        if let scene = window?.windowScene, note.object as? UIWindowScene === scene {
            resumeIfCurrent()
        }
    }

    @objc func windowBecameKey(_ note: Notification) {
        if let window, note.object as? UIWindow === window {
            resumeIfCurrent()
        }
    }

    @objc func windowResignedKey(_ note: Notification) {
        if let window, note.object as? UIWindow === window {
            park()
        }
    }

    func admits(_ packet: ScheduleTimelinePresentation) -> Bool {
        timelineReadPermitted && ownsReceipts(packet)
    }

    /// The retained owner's in-memory receipts, without a permission sample.
    func ownsReceipts(_ packet: ScheduleTimelinePresentation) -> Bool {
        guard let sourceOwner else { return false }
        let days = packet.days.compactMap { ScheduleTimelineCalendar.dayIndex($0.date) }
        return days.count == packet.days.count
            && ScheduleTimelineReadAuthority.shared.admits(owner: sourceOwner, receipts: packet.sourceReceipts, days: days)
    }

    var timelineReadPermitted: Bool {
        EventKitCalendarSnapshot.currentAccess() == "fullAccess"
    }

    func nativeSourceChanged() {
        retireDataSource()
        ensureDataSource()
    }

    func retireDataSource() {
        if let sourceOwner {
            ScheduleTimelineReadAuthority.shared.retire(sourceOwner)
        }
        sourceOwner = nil
        publishedSourceOwner = nil
        retirePreparedDays()
    }

    func ensureDataSource() {
        guard isCurrentWindow else { return }
        if sourceOwner == nil {
            // Only a new owner needs full access; an existing one already had it.
            guard timelineReadPermitted else { return }
            sourceOwner = ScheduleTimelineReadAuthority.shared.issueOwner()
        }
        guard let owner = sourceOwner, publishedSourceOwner != owner else { return }
        // Fabric assigns its event emitter in the current mount transaction.
        // The handoff cannot survive route/source retirement before delivery.
        DispatchQueue.main.async { [weak self] in
            guard let self, isCurrentWindow, sourceOwner == owner, publishedSourceOwner != owner, let eventSink else { return }
            publishedSourceOwner = owner
            eventSink("source", ["sessionRevision": sessionRevision, "sourceOwner": owner])
        }
    }

    @objc func initialTouch() {
        if observesInitialTouch.state == .began {
            markInteraction()
        }
    }

    func markInteraction() {
        // An already moving fallback date grid also owns its viewport. Late
        // source data must not put it back at a previous untouched start.
        guard !touched, window?.isKeyWindow == true, window?.windowScene?.activationState == .foregroundActive else { return }
        touched = true
        entryWeek = nil
        if isCurrentWindow {
            eventSink?("interaction", ["sessionRevision": sessionRevision])
        }
    }

    public func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
        // The passive first-touch witness never cancels scroll or interactive Back.
        true
    }

    public func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        (touch.location(in: list).y - list.bounds.minY) >= headerInset
    }

    public func scrollViewWillBeginDragging(_: UIScrollView) {
        markInteraction()
    }

    public func scrollViewDidEndDragging(_: UIScrollView, willDecelerate: Bool) {
        if !willDecelerate {
            viewportSettled()
        }
    }

    public func scrollViewDidEndDecelerating(_: UIScrollView) {
        viewportSettled()
    }

    /// A late untouched entry can jump to a different civil week before any
    /// user scroll settles. Report that committed week to the same range owner.
    func queueInitialViewport(_ week: Int, target: CGFloat) {
        let session = sessionRevision
        DispatchQueue.main.async { [weak self] in
            guard let self, isCurrentWindow, sessionRevision == session,
                  !self.touched, placedEntryWeek == week,
                  abs(list.contentOffset.y - target) <= 1
            else { return }
            publishCivilViewport(week)
        }
    }

    func viewportSettled() {
        guard pinch?.isPinching != true, isCurrentWindow else { return }
        publishCivilViewport(geometry.index(at: list.contentOffset.y + headerInset))
    }

    private func publishCivilViewport(_ week: Int) {
        let density = geometry.density
        if let lastCivilViewport, lastCivilViewport.session == sessionRevision,
           lastCivilViewport.week == week, lastCivilViewport.density == density
        {
            return
        }
        lastCivilViewport = (sessionRevision, week, density)
        eventSink?("viewport", ["sessionRevision": sessionRevision, "week": week, "density": geometry.density])
    }
}
