#import <React/RCTBridgeModule.h>
#include "MedGemmaNativeProof/LocalMedGemmaRuntimeLinkage.h"
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (ConversationExecutionModule, RCTEventEmitter)
#if (defined(OROT_LITERT_PRODUCT_SETUP) && defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) &&            \
     defined(OROT_LITERT_ORDINARY_TURN_OWNER)) ||                                                  \
    OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
RCT_EXTERN_METHOD(isPreparedOrdinaryLocalModel : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(selectPreparedOrdinaryLocalModel : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(ordinaryLocalToolCallsAvailable : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(openOrdinaryLocalText : (NSString *)correlation resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(runOrdinaryLocalText : (NSString *)correlation token : (NSString *)token text : (
    id)text resolver : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelOrdinaryLocalText : (NSString *)correlation)
RCT_EXTERN_METHOD(ordinaryStockFallbackAllowed : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(retireOrdinaryLocalModel : (BOOL)overrideCommitted resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
#endif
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
RCT_EXTERN_METHOD(isContinuedWorkCurrent : (NSString *)requestId resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(isActive : (NSString *)requestId resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
#if OROT_TESTS && (TARGET_OS_SIMULATOR || OROT_PHYSICAL_BACKGROUND_ROUTING_TEST)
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
RCT_EXTERN_METHOD(dailyReportPresentationState : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(encounterProtectedDataGeneration : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
