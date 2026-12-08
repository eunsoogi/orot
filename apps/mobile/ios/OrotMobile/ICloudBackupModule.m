#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (ICloudBackupModule, NSObject)
RCT_EXTERN_METHOD(availability : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject)
@end
