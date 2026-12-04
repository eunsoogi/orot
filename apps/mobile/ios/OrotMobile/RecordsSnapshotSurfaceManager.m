#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>

@interface RCT_EXTERN_MODULE (RecordsSnapshotSurfaceManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(presentationGeneration, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(diagnosticPaintToken, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(onRecordsCoverage, RCTDirectEventBlock)
@end
@interface RCT_EXTERN_MODULE (AppointmentPreparationSnapshotSurfaceManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(presentationGeneration, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(retireOnWindowRebind, BOOL)
RCT_EXPORT_VIEW_PROPERTY(parkOnSameWindowDetach, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onRecordsCoverage, RCTDirectEventBlock)
@end
