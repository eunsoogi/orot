#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTViewManager.h>

@interface RCT_EXTERN_MODULE (MealPhotoModule, RCTEventEmitter)
RCT_EXTERN_METHOD(dayPhotos : (NSString *)day resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(dayPhoto : (NSString *)identifier day : (NSString *)day saveHash : (NSString *)
                      hash resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(dayPhotoPreviews : (NSArray<NSString *> *)identifiers day : (NSString *)
                      day resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelDayPhotoPreviews : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(extendDayAccess : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cameraStatus : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject)
RCT_EXTERN_METHOD(requestCameraAccess : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(pickPhotos : (nonnull NSNumber *)limit resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(capturePhoto : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject)
RCT_EXTERN_METHOD(photoFiles : (NSArray<NSString *> *)ids resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(matchMealPhotoExamples : (NSString *)id examples : (NSArray<NSString *> *)
                      examples resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(ensureStampedPhotos : (NSArray<NSDictionary *> *)requests resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(prepareCardStamps : (NSArray<NSDictionary *> *)requests batch : (NSString *)
                      batch resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(exportStampedPhotos : (NSArray<NSDictionary *> *)items anchor : (NSString *)
                      anchor resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelStampedPhotoExport : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(invalidateCardDecodes)
RCT_EXTERN_METHOD(discardPhotos : (NSArray<NSString *> *)ids resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(stagePhotoDeletion : (NSArray<NSString *> *)ids resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(restorePhotoDeletion : (NSArray<NSString *> *)ids resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(commitPhotoDeletion : (NSArray<NSString *> *)ids resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(reconcilePhotoFiles : (NSArray<NSString *> *)retainedIDs resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
@end

@interface RCT_EXTERN_MODULE (MealPhotoCardImageManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(request, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onDecodeFailure, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onDecodeReady, RCTDirectEventBlock)
@end
