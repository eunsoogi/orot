#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (ICloudBackupModule, NSObject)
RCT_EXTERN_METHOD(availability : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject)
RCT_EXTERN_METHOD(prepareBackup : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(runBackup : (NSString *)token schemaVersion : (nonnull NSNumber *)
                      schemaVersion options : (NSDictionary *)options resolver : (
                          RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(accountState : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(discardBackup : (NSString *)token resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
