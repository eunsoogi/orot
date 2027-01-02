#pragma once

#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

NS_ASSUME_NONNULL_BEGIN

/// Base identity for this app's local generic-password records. The backup
/// keychain has a separate synchronizing authority and must not use this query.
static inline NSMutableDictionary *OrotLocalPasswordQuery(NSString *service,
                                                          NSString *_Nullable account,
                                                          NSString *_Nullable accessGroup) {
    NSMutableDictionary *query = [@{
        (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrSynchronizable : @NO,
    } mutableCopy];
    if (account != nil)
        query[(__bridge id)kSecAttrAccount] = account;
    if (accessGroup != nil)
        query[(__bridge id)kSecAttrAccessGroup] = accessGroup;
    return query;
}

/// Do not reuse a previously authenticated context across credential queries.
static inline void OrotAttachKeychainAuthentication(NSMutableDictionary *query,
                                                    NSString *_Nullable reason,
                                                    BOOL interactionNotAllowed) {
    LAContext *context = [[LAContext alloc] init];
    context.interactionNotAllowed = interactionNotAllowed;
    if (reason != nil)
        context.localizedReason = reason;
    query[(__bridge id)kSecUseAuthenticationContext] = context;
}

static inline CFStringRef _Nullable OrotPasswordAccessibility(NSString *value) {
    // These are the app's current write policies, including the historical
    // default and the synthetic backup eligibility fixture. Reading an old
    // item does not constrain or alter its existing accessibility attribute.
    if ([value isEqualToString:@"AccessibleWhenUnlocked"])
        return kSecAttrAccessibleWhenUnlocked;
    if ([value isEqualToString:@"AccessibleAfterFirstUnlock"])
        return kSecAttrAccessibleAfterFirstUnlock;
    if ([value isEqualToString:@"AccessibleWhenUnlockedThisDeviceOnly"])
        return kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    if ([value isEqualToString:@"AccessibleAfterFirstUnlockThisDeviceOnly"])
        return kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    return NULL;
}

NS_ASSUME_NONNULL_END
