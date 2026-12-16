#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

// Selection and approval travel separately. The exported item is never supplied by React.
@interface RCT_EXTERN_MODULE (OrotConversationMaterialShare, RCTEventEmitter)
RCT_EXTERN_METHOD(prepare : (NSDictionary *)selection resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(present : (NSString *)token digest : (NSString *)digest resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(retire : (NSString *)token)
@end
