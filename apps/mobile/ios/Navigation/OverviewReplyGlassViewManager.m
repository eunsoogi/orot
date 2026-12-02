#import <React/RCTViewManager.h>

// The native view paints only the reply silhouette; React owns all its content and actions.
@interface RCT_EXTERN_MODULE (OverviewReplyGlassViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(fallbackFillColor, UIColor)
RCT_EXPORT_VIEW_PROPERTY(fallbackBorderColor, UIColor)
@end
