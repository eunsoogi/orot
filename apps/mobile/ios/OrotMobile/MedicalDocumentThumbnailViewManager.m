#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

@interface MedicalDocumentThumbnailView : UIView
@end

@interface MedicalDocumentViewerLifetime : NSObject
+ (NSNumber *)begin:(NSString *)revision sourceID:(NSString *)sourceID hash:(NSString *)hash;
+ (NSNumber *)end:(NSString *)revision;
@end

@interface MedicalDocumentThumbnailViewManager : RCTViewManager
@end

@implementation MedicalDocumentThumbnailViewManager
RCT_EXPORT_MODULE(MedicalDocumentThumbnailView)
RCT_EXPORT_VIEW_PROPERTY(source, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(allowRead, BOOL)
RCT_EXPORT_VIEW_PROPERTY(viewerRequest, NSNumber)
RCT_EXPORT_VIEW_PROPERTY(onPreviewState, RCTDirectEventBlock)

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(beginViewerLifetime : (NSString *)revision sourceID : (
    NSString *)sourceID hash : (NSString *)hash) {
    return [MedicalDocumentViewerLifetime begin:revision sourceID:sourceID hash:hash];
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(endViewerLifetime : (NSString *)revision) {
    return [MedicalDocumentViewerLifetime end:revision];
}

- (UIView *)view {
    return [[MedicalDocumentThumbnailView alloc] initWithFrame:CGRectZero];
}
@end
