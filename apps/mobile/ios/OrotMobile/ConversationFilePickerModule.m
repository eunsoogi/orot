#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (ConversationFilePickerModule, NSObject)
RCT_EXTERN_METHOD(pickFile : (NSString *)draftKey maximumBytes : (nonnull NSNumber *)
                      maximumBytes resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(removeFile : (NSString *)draftKey receiptId : (NSString *)receiptId resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(invalidateDraft : (NSString *)draftKey resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(consumeVerifiedOriginal : (NSString *)draftKey receiptId : (NSString *)
                      receiptId mediaType : (NSString *)mediaType byteCount : (nonnull NSNumber *)
                          byteCount resolver : (RCTPromiseResolveBlock)
                              resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(consumeVerifiedLocalText : (NSString *)draftKey receiptId : (NSString *)
                      receiptId mediaType : (NSString *)mediaType byteCount : (nonnull NSNumber *)
                          byteCount resolver : (RCTPromiseResolveBlock)
                              resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
