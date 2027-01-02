#import "DeviceKeychainStorage.h"
#import "DeviceKeychainQuery.h"

OSStatus OrotReadDevicePassword(NSString *service, NSString *accessGroup, NSString *prompt,
                                NSDictionary **result) {
    *result = nil;
    NSMutableDictionary *query = OrotLocalPasswordQuery(service, nil, accessGroup);
    query[(__bridge id)kSecReturnAttributes] = @YES;
    query[(__bridge id)kSecReturnData] = @YES;
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    OrotAttachKeychainAuthentication(query, prompt, NO);
    CFTypeRef raw = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
    id item = CFBridgingRelease(raw);
    if (status != errSecSuccess)
        return status;

    // The account comes from the existing item, not a fabricated or inferred
    // identity; malformed successful reads are not treated as absent.
    if (![item isKindOfClass:NSDictionary.class] ||
        ![item[(__bridge id)kSecAttrService] isEqual:service])
        return errSecDecode;
    id account = item[(__bridge id)kSecAttrAccount];
    id bytes = item[(__bridge id)kSecValueData];
    if (![account isKindOfClass:NSString.class] || ![bytes isKindOfClass:NSData.class])
        return errSecDecode;
    NSString *password = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
    if (password == nil)
        return errSecDecode;
    *result = @{
        @"service" : service,
        @"username" : account,
        @"password" : password,
        @"storage" : @"keychain"
    };
    return errSecSuccess;
}

OSStatus OrotFindDevicePassword(NSString *service, NSString *accessGroup) {
    NSMutableDictionary *query = OrotLocalPasswordQuery(service, nil, accessGroup);
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    OrotAttachKeychainAuthentication(query, nil, YES);
    return SecItemCopyMatching((__bridge CFDictionaryRef)query, NULL);
}

OSStatus OrotRemoveDevicePassword(NSString *service, NSString *accessGroup) {
    return SecItemDelete(
        (__bridge CFDictionaryRef)OrotLocalPasswordQuery(service, nil, accessGroup));
}

OSStatus OrotWriteDevicePassword(NSString *service, NSString *account, NSString *password,
                                 NSString *accessGroup, NSString *accessibility) {
    CFStringRef protection = OrotPasswordAccessibility(accessibility);
    NSData *data = [password dataUsingEncoding:NSUTF8StringEncoding];
    if (!protection || !data)
        return errSecParam;

    // The previous writer replaced a whole service, not only a matching
    // account. Preserve that explicit write behavior; never clear a service
    // on reads, and never continue after a failed deletion.
    OSStatus status = OrotRemoveDevicePassword(service, accessGroup);
    if (status != errSecSuccess && status != errSecItemNotFound)
        return status;
    NSMutableDictionary *item = OrotLocalPasswordQuery(service, account, accessGroup);
    item[(__bridge id)kSecAttrAccessible] = (__bridge id)protection;
    item[(__bridge id)kSecValueData] = data;
    item[(__bridge id)kSecUseDataProtectionKeychain] = @YES;
    return SecItemAdd((__bridge CFDictionaryRef)item, NULL);
}
