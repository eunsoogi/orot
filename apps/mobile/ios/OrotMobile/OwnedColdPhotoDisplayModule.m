#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTViewManager.h>

// Canonical installation and all write operations remain native-only.
@interface RCT_EXTERN_MODULE (OwnedColdPhotoDisplayModule, RCTEventEmitter)
RCT_EXTERN_METHOD(openOwnedColdPhotoDisplay : (NSString *)generation resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(isOwnedColdPhotoDisplayCurrent : (NSString *)token)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(admitsOwnedColdPhotoReply : (NSString *)
                                            token replyId : (NSString *)replyId)
RCT_EXTERN_METHOD(readOwnedColdPhotoReply : (NSString *)token replyId : (NSString *)
                      replyId resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(releaseOwnedColdPhotoReply : (NSString *)token replyId : (NSString *)replyId)
RCT_EXTERN_METHOD(closeOwnedColdPhotoDisplay : (NSString *)token)
RCT_EXTERN_METHOD(photoRetentionSettingsState : (NSString *)token resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(confirmPhotoRetentionSettings : (NSString *)token resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(revokePhotoRetentionSettings : (NSString *)token resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(retirePhotoRetentionSettings : (NSString *)token)
RCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(retirePhotoRetentionAuthorization)
@end

@interface RCT_EXTERN_MODULE (OwnedPhotoSettingsAnchorManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(routeToken, NSString)
RCT_EXPORT_VIEW_PROPERTY(onAnchorReady, RCTDirectEventBlock)
@end
