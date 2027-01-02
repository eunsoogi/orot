#import <React/RCTBridgeModule.h>
#import "DeviceKeychainStorage.h"

@interface OrotDeviceKeychain : NSObject <RCTBridgeModule>
@end

@implementation OrotDeviceKeychain

RCT_EXPORT_MODULE(OrotDeviceKeychain)

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (dispatch_queue_t)methodQueue {
    // Security calls can block; preserve serialized, off-main credential operations.
    return dispatch_queue_create("com.orot.mobile.device-keychain", DISPATCH_QUEUE_SERIAL);
}

static BOOL validScope(NSDictionary *options) {
    return [options[@"service"] isKindOfClass:NSString.class] && [options[@"service"] length] > 0 &&
           (options[@"accessGroup"] == nil ||
            [options[@"accessGroup"] isKindOfClass:NSString.class]) &&
           (options[@"cloudSync"] == nil || [options[@"cloudSync"] isEqual:@NO]);
}

static void rejectStatus(RCTPromiseRejectBlock reject, OSStatus status) {
    // Existing readiness logic distinguishes decimal errSecInteractionNotAllowed
    // from other errors. Never include the requested service or secret in errors.
    reject([NSString stringWithFormat:@"%d", (int)status], @"Keychain operation failed.", nil);
}

RCT_EXPORT_METHOD(getGenericPassword : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
    if (!validScope(options)) {
        rejectStatus(reject, errSecParam);
        return;
    }
    id prompt = options[@"authenticationPrompt"];
    if (prompt != nil && ![prompt isKindOfClass:NSDictionary.class]) {
        rejectStatus(reject, errSecParam);
        return;
    }
    id title = prompt[@"title"] ?: @"Authenticate to retrieve secret";
    if (![title isKindOfClass:NSString.class]) {
        rejectStatus(reject, errSecParam);
        return;
    }
    NSDictionary *credential = nil;
    OSStatus status =
        OrotReadDevicePassword(options[@"service"], options[@"accessGroup"], title, &credential);
    if (status == errSecItemNotFound)
        resolve(@NO);
    else if (status == errSecSuccess)
        resolve(credential);
    else
        rejectStatus(reject, status);
}

RCT_EXPORT_METHOD(setGenericPassword : (NSString *)account password : (NSString *)
                      password options : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
    id accessibility = options[@"accessible"] ?: @"AccessibleAfterFirstUnlock";
    if (!validScope(options) || options[@"accessControl"] != nil ||
        ![account isKindOfClass:NSString.class] || ![password isKindOfClass:NSString.class] ||
        ![accessibility isKindOfClass:NSString.class]) {
        rejectStatus(reject, errSecParam);
        return;
    }
    NSString *service = options[@"service"];
    OSStatus status =
        OrotWriteDevicePassword(service, account, password, options[@"accessGroup"], accessibility);
    if (status == errSecSuccess)
        resolve(@{@"service" : service, @"storage" : @"keychain"});
    else
        rejectStatus(reject, status);
}

RCT_EXPORT_METHOD(resetGenericPassword : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
    if (!validScope(options)) {
        rejectStatus(reject, errSecParam);
        return;
    }
    OSStatus status = OrotRemoveDevicePassword(options[@"service"], options[@"accessGroup"]);
    if (status == errSecSuccess || status == errSecItemNotFound)
        resolve(@YES);
    else
        rejectStatus(reject, status);
}

RCT_EXPORT_METHOD(hasGenericPassword : (NSDictionary *)options resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
    if (!validScope(options)) {
        rejectStatus(reject, errSecParam);
        return;
    }
    OSStatus status = OrotFindDevicePassword(options[@"service"], options[@"accessGroup"]);
    if (status == errSecSuccess || status == errSecInteractionNotAllowed)
        resolve(@YES);
    else if (status == errSecItemNotFound)
        resolve(@NO);
    else
        rejectStatus(reject, status);
}

@end
