#pragma once
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#include <algorithm>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>

namespace orot::startup {
struct KeychainItem {
    OSStatus status;
    NSDictionary *attributes;
};

inline KeychainItem readItem(NSString *service, NSString *account) {
    LAContext *context = [[LAContext alloc] init];
    context.interactionNotAllowed = YES;
    NSDictionary *query = @{
        (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrAccount : account,
        (__bridge id)kSecAttrSynchronizable : @NO,
        (__bridge id)kSecReturnAttributes : @YES,
        (__bridge id)kSecReturnData : @YES,
        (__bridge id)kSecUseAuthenticationContext : context,
        (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne,
    };
    CFTypeRef raw = nullptr;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
    id value = CFBridgingRelease(raw);
    if (status != errSecSuccess)
        return {status, nil};
    if (![value isKindOfClass:NSDictionary.class] ||
        ![value[(__bridge id)kSecAttrAccount] isEqual:account] ||
        ![value[(__bridge id)kSecAttrService] isEqual:service])
        return {errSecDecode, nil};
    return {status, value};
}

enum class Marker { pending, ready };

inline std::optional<Marker> readMarker() {
    auto marker = readItem(@"com.orot.mobile.database-initialization.v1", @"state");
    if (marker.status == errSecItemNotFound)
        return std::nullopt;
    id data = marker.attributes[(__bridge id)kSecValueData];
    if (marker.status != errSecSuccess ||
        ![marker.attributes[(__bridge id)kSecAttrAccessible]
            isEqual:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly])
        throw std::runtime_error("Canonical database marker unavailable");
    if ([data isEqual:[@"pending" dataUsingEncoding:NSUTF8StringEncoding]])
        return Marker::pending;
    if (![data isEqual:[@"ready" dataUsingEncoding:NSUTF8StringEncoding]])
        throw std::runtime_error("Canonical database marker invalid");

    return Marker::ready;
}

inline std::optional<std::string> readKey() {
    auto key = readItem(@"com.orot.mobile.database-encryption-key.v1", @"database");
    // The stock key resolver classifies a genuinely absent item for Backup.
    // No native connection was opened, so Backup can retain its recovery error.
    if (key.status == errSecItemNotFound)
        return std::nullopt;
    id accessibility = key.attributes[(__bridge id)kSecAttrAccessible];
    id bytes = key.attributes[(__bridge id)kSecValueData];
    if (key.status != errSecSuccess ||
        (![accessibility isEqual:(__bridge id)kSecAttrAccessibleWhenUnlocked] &&
         ![accessibility isEqual:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) ||
        ![bytes isKindOfClass:NSData.class] || [bytes length] != 64)
        throw std::runtime_error("Canonical database key unavailable");
    const auto *keyBytes = static_cast<const char *>(((NSData *)bytes).bytes);
    const std::string_view encoded(keyBytes, 64);
    if (!std::all_of(encoded.begin(), encoded.end(), [](unsigned char value) {
            return (value >= '0' && value <= '9') || (value >= 'a' && value <= 'f') ||
                   (value >= 'A' && value <= 'F');
        }))
        throw std::runtime_error("Canonical database key invalid");
    return std::string(encoded);
}

} // namespace orot::startup
