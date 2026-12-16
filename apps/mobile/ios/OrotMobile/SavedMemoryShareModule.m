#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (OrotSavedMemoryShare, NSObject)
RCT_EXTERN_METHOD(eligible : (NSArray *)ids revision : (NSString *)revision resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(capture : (NSString *)identifier revision : (NSString *)revision attachment : (
    NSString *)attachment resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(present : (NSString *)ticket digest : (NSString *)digest resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(retire : (NSString *)ticket)
@end
