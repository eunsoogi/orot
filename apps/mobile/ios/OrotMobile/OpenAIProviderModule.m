#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <TargetConditionals.h>

@interface RCT_EXTERN_MODULE (OpenAIProviderModule, RCTEventEmitter)
RCT_EXTERN_METHOD(listModels : (NSString *)issuedClientID resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(listAccounts : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject)
RCT_EXTERN_METHOD(loadAccountSummary : (NSString *)issuedClientID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(signIn : (NSString *)existingIssuedClientID resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelSignIn)
RCT_EXTERN_METHOD(signOut : (NSString *)issuedClientID resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(startResponse : (NSDictionary *)request requestId : (NSString *)
                      requestId issuedClientID : (NSString *)issuedClientID)
RCT_EXTERN_METHOD(startPhotoResponse : (NSDictionary *)request requestId : (NSString *)
                      requestId issuedClientID : (NSString *)issuedClientID)
RCT_EXTERN_METHOD(startPhotoResponseWithOriginalSelection : (NSDictionary *)
                      request requestId : (NSString *)requestId issuedClientID : (NSString *)
                          issuedClientID tokens : (NSArray<NSString *> *)tokens)
RCT_EXTERN_METHOD(startSteerableResponse : (NSDictionary *)request requestId : (NSString *)
                      requestId issuedClientID : (NSString *)issuedClientID)
RCT_EXTERN_METHOD(steerResponse : (NSString *)requestId submissionId : (NSString *)
                      submissionId text : (NSString *)text resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelResponse : (NSString *)requestId)
RCT_EXTERN_METHOD(acknowledgePhotoTerminal : (NSString *)requestId receipt : (NSString *)
                      receipt resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
// Keep fixture bridge methods out of devices and ordinary Release apps; simulator test builds opt
// in with OROT_TESTS.
#if (DEBUG || OROT_TESTS) && TARGET_OS_SIMULATOR
RCT_EXTERN_METHOD(prepareSyntheticFixture : (NSString *)scenario resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(probeAuthSessionCancellation : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(restoreSyntheticAccountForSignIn : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(removeSyntheticFixture : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
#endif
@end
