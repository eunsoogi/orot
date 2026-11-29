import UIKit

/// Owns both the UIKit row geometry and the corresponding anchored offset.
@MainActor
final class ScheduleTimelineLayout: UICollectionViewLayout {
    struct Anchor {
        let index: Int
        let fixed: CGFloat
        let fraction: CGFloat
    }

    private(set) var density: CGFloat = 0
    var viewportGeometryChanged: (() -> Void)?
    private(set) var baseHeight: CGFloat = 92
    private(set) var caption: CGFloat = 44
    var trailingGutter: CGFloat = 0
    var height: CGFloat {
        baseHeight + density * 14
    }

    func captionHeight(_ index: Int) -> CGFloat {
        ScheduleTimelineCalendar.hasCaption(index) ? caption : 0
    }

    func top(_ index: Int) -> CGFloat {
        CGFloat(index) * height + CGFloat(ScheduleTimelineCalendar.precedingCaptions(index)) * caption
    }

    func index(at y: CGFloat) -> Int {
        var low = 0
        var high = ScheduleTimelineCalendar.weekCount
        while low + 1 < high {
            let middle = (low + high) / 2
            if top(middle) <= y {
                low = middle
            } else {
                high = middle
            }
        }
        return low
    }

    override var collectionViewContentSize: CGSize {
        CGSize(width: collectionView?.bounds.width ?? 0, height: top(ScheduleTimelineCalendar.weekCount))
    }

    override func layoutAttributesForItem(at path: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard let collectionView, path.section == 0, (0 ..< ScheduleTimelineCalendar.weekCount).contains(path.item) else { return nil }
        let attributes = UICollectionViewLayoutAttributes(forCellWith: path)
        attributes.frame = CGRect(x: 0, y: top(path.item),
                                  width: max(0, collectionView.bounds.width - trailingGutter),
                                  height: height + captionHeight(path.item))
        return attributes
    }

    override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
        guard !rect.isEmpty else { return [] }
        let first = index(at: rect.minY)
        let last = index(at: rect.maxY)
        return (first ... last).compactMap { layoutAttributesForItem(at: IndexPath(item: $0, section: 0)) }
    }

    override func shouldInvalidateLayout(forBoundsChange next: CGRect) -> Bool {
        collectionView?.bounds.size != next.size
    }

    func anchor(at viewportY: CGFloat) -> Anchor? {
        guard let collectionView, viewportY.isFinite else { return nil }
        let y = collectionView.contentOffset.y + viewportY
        let index = index(at: y)
        let inside = max(0, y - top(index))
        let fixed = min(inside, captionHeight(index))
        return Anchor(index: index, fixed: fixed, fraction: (inside - fixed) / height)
    }

    func update(baseHeight: CGFloat, caption: CGFloat, density: CGFloat?, trailingGutter: CGFloat, anchor: Anchor?, viewportY: CGFloat) {
        let oldSize = collectionViewContentSize
        self.baseHeight = baseHeight
        self.caption = caption
        self.trailingGutter = trailingGutter
        if let density {
            self.density = density
        }
        invalidate(oldSize: oldSize, anchor: anchor, viewportY: viewportY)
    }

    func apply(density: CGFloat, around anchor: Anchor, viewportY: CGFloat) {
        guard density.isFinite, viewportY.isFinite else { return }
        let oldSize = collectionViewContentSize
        self.density = max(0, min(6, density))
        invalidate(oldSize: oldSize, anchor: anchor, viewportY: viewportY)
    }

    private func invalidate(oldSize: CGSize, anchor: Anchor?, viewportY: CGFloat) {
        guard let collectionView else { return }
        let newSize = collectionViewContentSize
        let context = UICollectionViewLayoutInvalidationContext()
        context.contentSizeAdjustment = CGSize(width: 0, height: newSize.height - oldSize.height)
        if let anchor {
            let desired = top(anchor.index) + anchor.fixed + anchor.fraction * height - viewportY
            let inset = collectionView.adjustedContentInset
            let low = -inset.top
            let high = max(low, newSize.height + inset.bottom - collectionView.bounds.height)
            context.contentOffsetAdjustment = CGPoint(x: 0, y: max(low, min(high, desired)) - collectionView.contentOffset.y)
        }
        invalidateLayout(with: context)
        collectionView.layoutIfNeeded()
        viewportGeometryChanged?()
    }
}
