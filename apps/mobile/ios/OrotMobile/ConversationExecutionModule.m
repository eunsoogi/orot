#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (ConversationExecutionModule, RCTEventEmitter)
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
RCT_EXTERN_METHOD(overviewSceneReadiness : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(overviewChartForegroundStamp : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(encounterProtectedDataGeneration : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
