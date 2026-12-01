#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

// Canonical installation and all write operations remain native-only.
@interface RCT_EXTERN_MODULE (OwnedColdPhotoDisplayModule, RCTEventEmitter)
RCT_EXTERN_METHOD(openOwnedColdPhotoDisplay : (NSString *)generation resolver :
    (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(isOwnedColdPhotoDisplayCurrent : (NSString *)token)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(admitsOwnedColdPhotoReply : (NSString *)token replyId : (NSString *)replyId)
RCT_EXTERN_METHOD(readOwnedColdPhotoReply : (NSString *)token replyId : (NSString *)replyId resolver :
    (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(releaseOwnedColdPhotoReply : (NSString *)token replyId : (NSString *)replyId)
RCT_EXTERN_METHOD(closeOwnedColdPhotoDisplay : (NSString *)token)
@end
