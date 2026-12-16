#pragma once

#import <UIKit/UIKit.h>

/// The React host supplies the full height of this single row before UIKit lays it out.
NS_INLINE void OrotUseMeasuredMaterialSwipeRow(UITableView *table) {
    table.scrollEnabled = NO;
    table.separatorStyle = UITableViewCellSeparatorStyleNone;
    table.backgroundColor = UIColor.clearColor;
    table.semanticContentAttribute = UISemanticContentAttributeForceLeftToRight;
    table.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    table.directionalLayoutMargins = NSDirectionalEdgeInsetsZero;
    table.sectionHeaderTopPadding = 0;
    table.estimatedRowHeight = 0;
    table.estimatedSectionHeaderHeight = 0;
    table.estimatedSectionFooterHeight = 0;
}

/// Clip the moving content, never the stationary viewport or UIKit's action buttons.
/// Begin synchronously so even a drag that reverses before React commits is rounded.
NS_INLINE void OrotClipMaterialSwipeFace(UITableViewCell *cell, CGFloat radius) {
    cell.contentView.layer.cornerRadius = radius;
    cell.contentView.clipsToBounds = radius > 0;
}

/// Keep the grouped action presentation while fitting the actual row into the
/// row-sized host. UIKit can reserve table chrome even without a section title.
NS_INLINE void OrotLayoutMaterialSwipeTable(UITableView *table, CGRect viewport, BOOL swipeActive) {
    // UIKit owns the row position until it finishes editing the swiped row.
    if (swipeActive || table.isEditing)
        return;
    table.frame = viewport;
    table.rowHeight = CGRectGetHeight(viewport);
    if (CGRectIsEmpty(viewport))
        return;
    [table layoutIfNeeded];
    NSIndexPath *firstRow = [NSIndexPath indexPathForRow:0 inSection:0];
    CGRect row = [table rectForRowAtIndexPath:firstRow];
    if (!table.isEditing && !CGRectIsEmpty(row) &&
        CGRectGetMinY(row) != CGRectGetMinY(table.bounds))
        [table scrollToRowAtIndexPath:firstRow
                     atScrollPosition:UITableViewScrollPositionTop
                             animated:NO];
}
