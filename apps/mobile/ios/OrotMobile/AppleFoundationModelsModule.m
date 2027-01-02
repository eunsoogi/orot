#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (AppleFoundationModelsModule, RCTEventEmitter)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(dailyProtectionEpoch)
RCT_EXTERN_METHOD(getAvailability : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getPrivateCloudComputeAvailability : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(generate : (NSDictionary *)payload requestId : (NSString *)requestId resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(generateEncounterPage : (NSDictionary *)payload requestId : (NSString *)requestId
                      receipt : (NSDictionary *)receipt page : (NSInteger)page resolver : (
                          RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(startStream : (NSDictionary *)payload requestId : (NSString *)requestId)
RCT_EXTERN_METHOD(cancel : (NSString *)requestId)
RCT_EXTERN_METHOD(retireToolCallback : (NSString *)requestId callId : (NSString *)
                      callId resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(countTokens : (NSArray *)pieces resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getImageInputSupport : (NSString *)route resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(analyzeImages : (NSDictionary *)payload requestId : (NSString *)
                      requestId resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
@end

@interface RCT_EXTERN_MODULE (OrotProviderDiagnostics, NSObject)
RCT_EXTERN_METHOD(reportPromptCache : (NSNumber *)read creation : (NSNumber *)creation)
RCT_EXTERN_METHOD(report : (NSString *)feature stage : (NSString *)stage outcome : (NSString *)
                      outcome)
RCT_EXTERN_METHOD(reportRecentAttempt : (NSString *)stage outcome : (NSString *)
                      outcome attempt : (NSInteger)attempt monotonicMs : (NSInteger)monotonicMs)
RCT_EXTERN_METHOD(readProcessWitness : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(awaitFirstDisplay : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(awaitColdOverviewEnd : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
