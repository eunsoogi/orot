#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

@interface MedicalDocumentThumbnailView : UIView
@end

@interface MedicalDocumentThumbnailViewManager : RCTViewManager
@end

@implementation MedicalDocumentThumbnailViewManager
RCT_EXPORT_MODULE(MedicalDocumentThumbnailView)
RCT_EXPORT_VIEW_PROPERTY(source, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(allowRead, BOOL)

- (UIView *)view {
    return [[MedicalDocumentThumbnailView alloc] initWithFrame:CGRectZero];
}
@end
