#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <TargetConditionals.h>

// Native-only installation is intentionally absent from the bridge methods.
@interface RCT_EXTERN_MODULE (OrotSelectedEncounterPageOwner, RCTEventEmitter)
RCT_EXTERN_METHOD(hasSelectedEncounterPageIssuer : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(prepareSelectedEncounterPage : (NSDictionary *)entry resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(armSelectedEncounterPage : (NSString *)token resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(retireSelectedEncounterPage : (NSString *)token resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(completeSelectedEncounterPage : (NSString *)token resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
RCT_EXTERN_METHOD(selectedEncounterFixture : (NSString *)action resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
#endif
@end
