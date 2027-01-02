#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <XCTest/XCTest.h>

#import "../OrotMobile/DeviceKeychainQuery.h"
#import "../OrotMobile/DeviceKeychainStorage.h"

@interface DeviceKeychainStorageIntegrationTests : XCTestCase
@end

@implementation DeviceKeychainStorageIntegrationTests

- (void)testReadsLegacyPasswordWithoutRewritingItsPersistentReference {
    NSString *service =
        [@"com.orot.tests.keychain.legacy." stringByAppendingString:NSUUID.UUID.UUIDString];
    NSString *account = @"legacy-account";
    NSString *password = @"합성 fixture 🧪";
    // Independent historical writer: reproduce the former package's local
    // service/account/data/accessibility and data-protection add attributes.
    NSDictionary *identity = @{
        (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrAccount : account,
        (__bridge id)kSecAttrSynchronizable : @NO,
    };
    NSMutableDictionary *oldItem = [identity mutableCopy];
    oldItem[(__bridge id)kSecValueData] = [password dataUsingEncoding:NSUTF8StringEncoding];
    oldItem[(__bridge id)kSecAttrAccessible] =
        (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    oldItem[(__bridge id)kSecUseDataProtectionKeychain] = @YES;
    XCTAssertEqual(SecItemAdd((__bridge CFDictionaryRef)oldItem, NULL), (OSStatus)errSecSuccess);

    @try {
        NSMutableDictionary *inspect = [identity mutableCopy];
        inspect[(__bridge id)kSecReturnPersistentRef] = @YES;
        inspect[(__bridge id)kSecReturnAttributes] = @YES;
        inspect[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef beforeRaw = NULL;
        XCTAssertEqual(SecItemCopyMatching((__bridge CFDictionaryRef)inspect, &beforeRaw),
                       (OSStatus)errSecSuccess);
        NSDictionary *before = CFBridgingRelease(beforeRaw);
        XCTAssertNotNil(before[(__bridge id)kSecValuePersistentRef]);
        XCTAssertEqual(OrotFindDevicePassword(service, nil), (OSStatus)errSecSuccess);

        NSDictionary *credential = nil;
        XCTAssertEqual(
            OrotReadDevicePassword(service, nil, @"Read synthetic legacy item", &credential),
            (OSStatus)errSecSuccess);
        XCTAssertEqualObjects(credential[@"service"], service);
        XCTAssertEqualObjects(credential[@"username"], account);
        XCTAssertEqualObjects(credential[@"password"], password);

        CFTypeRef afterRaw = NULL;
        XCTAssertEqual(SecItemCopyMatching((__bridge CFDictionaryRef)inspect, &afterRaw),
                       (OSStatus)errSecSuccess);
        NSDictionary *after = CFBridgingRelease(afterRaw);
        // The original local-only identity owns the service, account, class and
        // synchronization attributes. Compare those plus stored properties.
        NSArray *preservedAttributes = [identity.allKeys arrayByAddingObjectsFromArray:@[
            (__bridge id)kSecValuePersistentRef, (__bridge id)kSecValueData,
            (__bridge id)kSecAttrAccessible, (__bridge id)kSecAttrAccessGroup
        ]];
        for (id key in preservedAttributes) {
            XCTAssertEqualObjects(after[key], before[key]);
        }
    } @finally {
        XCTAssertEqual(SecItemDelete((__bridge CFDictionaryRef)identity), (OSStatus)errSecSuccess);
    }
}

- (void)testExplicitReplacementKeepsLocalServiceOwnershipAndPreservesOtherServices {
    NSString *service =
        [@"com.orot.tests.keychain.replace." stringByAppendingString:NSUUID.UUID.UUIDString];
    NSString *other = [service stringByAppendingString:@".other"];
    @try {
        XCTAssertEqual(
            OrotWriteDevicePassword(service, @"old", @"original", nil, @"AccessibleWhenUnlocked"),
            (OSStatus)errSecSuccess);
        XCTAssertEqual(OrotWriteDevicePassword(other, @"separate", @"other value", nil,
                                               @"AccessibleAfterFirstUnlockThisDeviceOnly"),
                       (OSStatus)errSecSuccess);
        XCTAssertEqual(OrotWriteDevicePassword(service, @"bad", @"not saved", nil, @"unknown"),
                       (OSStatus)errSecParam);
        NSDictionary *credential = nil;
        XCTAssertEqual(OrotReadDevicePassword(service, nil, @"Read fixture", &credential),
                       (OSStatus)errSecSuccess);
        XCTAssertEqualObjects(credential[@"username"], @"old");
        XCTAssertEqualObjects(credential[@"password"], @"original");

        XCTAssertEqual(OrotWriteDevicePassword(service, @"new", @"updated", nil,
                                               @"AccessibleWhenUnlockedThisDeviceOnly"),
                       (OSStatus)errSecSuccess);
        XCTAssertEqual(OrotReadDevicePassword(service, nil, @"Read fixture", &credential),
                       (OSStatus)errSecSuccess);
        XCTAssertEqualObjects(credential[@"username"], @"new");
        XCTAssertEqualObjects(credential[@"password"], @"updated");
        NSDictionary *old = OrotLocalPasswordQuery(service, @"old", nil);
        XCTAssertEqual(SecItemCopyMatching((__bridge CFDictionaryRef)old, NULL),
                       (OSStatus)errSecItemNotFound);
        XCTAssertEqual(OrotRemoveDevicePassword(service, nil), (OSStatus)errSecSuccess);
        XCTAssertEqual(OrotFindDevicePassword(service, nil), (OSStatus)errSecItemNotFound);
        XCTAssertEqual(OrotReadDevicePassword(service, nil, @"Read absent fixture", &credential),
                       (OSStatus)errSecItemNotFound);
        XCTAssertNil(credential);
        XCTAssertEqual(OrotReadDevicePassword(other, nil, @"Read other fixture", &credential),
                       (OSStatus)errSecSuccess);
        XCTAssertEqualObjects(credential[@"username"], @"separate");
        XCTAssertEqualObjects(credential[@"password"], @"other value");
    } @finally {
        OrotRemoveDevicePassword(service, nil);
        OrotRemoveDevicePassword(other, nil);
    }
}

@end
