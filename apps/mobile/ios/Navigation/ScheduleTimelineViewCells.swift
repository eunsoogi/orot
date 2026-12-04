import UIKit

/// Binds reusable cells and dispatches only actions from the current painted revision.
extension ScheduleTimelineView: UICollectionViewDataSource {
    public func collectionView(_: UICollectionView, numberOfItemsInSection _: Int) -> Int {
        ScheduleTimelineCalendar.weekCount
    }

    public func collectionView(_ collectionView: UICollectionView, cellForItemAt path: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "week", for: path) as! ScheduleTimelineCell
        bind(cell, at: path)
        return cell
    }

    private func bind(_ cell: ScheduleTimelineCell, at path: IndexPath) {
        let revision = presentation?.revision
        cell.bind(week: path.item, caption: geometry.captionHeight(path.item), density: geometry.density,
                  presentation: presentation, days: days)
        { [weak self] action in
            guard let self, let revision, let presentation, revision == presentation.revision,
                  isCurrentWindow else { return }
            // An explicit open is a real read: denied or restricted access
            // clears the rows instead of opening stale data.
            guard timelineReadPermitted else {
                retireDataSource()
                return
            }
            guard ownsReceipts(presentation) else { return }
            markInteraction()
            switch action {
            case let .date(date):
                guard days[date] != nil else { return }
                eventSink?("day", ["revision": revision, "date": date])
            case let .event(date, token):
                guard days[date]?.events.contains(where: { $0.token == token }) == true else { return }
                eventSink?("event", ["revision": revision, "date": date, "token": token])
            case let .overflow(date):
                guard let day = days[date], day.overflowCount + day.events.count > (self.geometry.density >= 3 ? 2 : 1)
                else { return }
                eventSink?("overflow", ["revision": revision, "date": date])
            }
        }
    }

    func refreshVisibleCells() {
        for path in list.indexPathsForVisibleItems {
            if let cell = list.cellForItem(at: path) as? ScheduleTimelineCell {
                bind(cell, at: path)
            }
        }
    }

    func resizeVisibleCells() {
        for path in list.indexPathsForVisibleItems {
            if let cell = list.cellForItem(at: path) as? ScheduleTimelineCell {
                cell.resize(density: geometry.density, caption: geometry.captionHeight(path.item))
                cell.layoutIfNeeded()
            }
        }
    }
}
