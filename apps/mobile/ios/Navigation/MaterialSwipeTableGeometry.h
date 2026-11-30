#pragma once

#import <UIKit/UIKit.h>

/// The React host supplies the full height of this single row before UIKit lays it out.
NS_INLINE void OrotUseMeasuredMaterialSwipeRow(UITableView *table) {
    table.estimatedRowHeight = 0;
    table.estimatedSectionHeaderHeight = 0;
    table.estimatedSectionFooterHeight = 0;
}

/// Keep the grouped action presentation while fitting the actual row into the
/// row-sized host. UIKit can reserve table chrome even without a section title.
NS_INLINE void OrotLayoutMaterialSwipeTable(UITableView *table, CGRect viewport) {
    table.frame = viewport;
    table.rowHeight = CGRectGetHeight(viewport);
    if (CGRectIsEmpty(viewport))
        return;
    [table layoutIfNeeded];
    NSIndexPath *firstRow = [NSIndexPath indexPathForRow:0 inSection:0];
    CGRect row = [table rectForRowAtIndexPath:firstRow];
    if (!CGRectIsEmpty(row) && CGRectGetMinY(row) != CGRectGetMinY(table.bounds))
        [table scrollToRowAtIndexPath:firstRow
                     atScrollPosition:UITableViewScrollPositionTop
                             animated:NO];
}
