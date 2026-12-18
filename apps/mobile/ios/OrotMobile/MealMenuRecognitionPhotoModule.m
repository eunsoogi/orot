#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (MealMenuRecognitionPhotoModule, NSObject)
RCT_EXTERN_METHOD(cleanRecognitionPhotos : (NSArray<NSString *> *)ids resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(readCleanPackageLabelGroups : (NSArray<NSString *> *)ids resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
