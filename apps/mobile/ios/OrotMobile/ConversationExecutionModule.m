#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTViewManager.h>

@interface RCT_EXTERN_MODULE (ConversationExecutionModule, RCTEventEmitter)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(capturePhotoRouteGeneration)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(retirePhotoRouteGeneration)
RCT_EXTERN_METHOD(processIdentity : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(begin : (NSString *)requestId resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(beginPreparation : (NSString *)attempt resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(work : (NSString *)requestId active : (BOOL)active)
RCT_EXTERN_METHOD(reportStatus : (NSString *)requestId stage : (NSString *)stage)
RCT_EXTERN_METHOD(committed : (NSString *)requestId)
RCT_EXTERN_METHOD(end : (NSString *)requestId)
RCT_EXTERN_METHOD(isPauseCurrent : (NSString *)requestId warning : (NSString *)warning resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(isActive : (NSString *)requestId resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
#if OROT_TESTS && TARGET_OS_SIMULATOR
RCT_EXTERN_METHOD(signalBackgroundCommit : (NSString *)requestId token : (NSString *)
                      token resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(backgroundContinuedGrant : (NSString *)requestId token : (NSString *)
                      token resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(signalContinuedBackgroundCommit : (NSString *)requestId token : (NSString *)
                      token grant : (NSString *)grant resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(signalBackgroundFailure : (NSString *)token)
#endif
RCT_EXTERN_METHOD(protectedDataAvailable : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(encounterProtectedDataGeneration : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end

@interface RCT_EXTERN_MODULE (ConversationPhotoRouteMountViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(logicalGeneration, NSString)
RCT_EXPORT_VIEW_PROPERTY(durableSession, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onDurableMount, RCTDirectEventBlock)
@end
