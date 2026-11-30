#pragma once

#import <UIKit/UIKit.h>

/// The React host measures just the row. A grouped table uses its system spacing
/// for zero section heights, which moves the cell below that fixed viewport.
NS_INLINE void OrotRemoveMaterialSwipeSectionSpacing(UITableView *table) {
    table.estimatedSectionHeaderHeight = 0;
    table.estimatedSectionFooterHeight = 0;
    table.sectionHeaderHeight = CGFLOAT_MIN;
    table.sectionFooterHeight = CGFLOAT_MIN;
}
