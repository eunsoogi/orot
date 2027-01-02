#import <React/RCTViewManager.h>

// Keep view props and the existing selection event in the standard React bridge.
@interface RCT_EXTERN_MODULE (AppHealthPlotViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(plotJSON, NSString)
RCT_EXPORT_VIEW_PROPERTY(selectionEnabled, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onPlotSelection, RCTDirectEventBlock)
@end
