// Inspect the modern authentication query against the host LocalAuthentication framework.
// This checks request construction, not biometric or device authentication.
#import "DeviceKeychainQuery.h"

int main(void) {
    @autoreleasepool {
        NSString *contextKey = (__bridge NSString *)kSecUseAuthenticationContext;
        NSMutableDictionary *first =
            OrotLocalPasswordQuery(@"synthetic-service", @"synthetic-account", @"synthetic-group");
        NSMutableDictionary *second = OrotLocalPasswordQuery(@"other-service", nil, nil);
        OrotAttachKeychainAuthentication(first, @"Read the synthetic fixture", NO);
        OrotAttachKeychainAuthentication(second, @"Read another fixture", NO);
        LAContext *firstContext = first[contextKey];
        LAContext *secondContext = second[contextKey];
        BOOL passed =
            [firstContext isKindOfClass:[LAContext class]] &&
            [secondContext isKindOfClass:[LAContext class]] && firstContext != secondContext &&
            [firstContext.localizedReason isEqualToString:@"Read the synthetic fixture"] &&
            [secondContext.localizedReason isEqualToString:@"Read another fixture"] &&
            [first[(__bridge id)kSecAttrService] isEqualToString:@"synthetic-service"] &&
            [first[(__bridge id)kSecAttrAccount] isEqualToString:@"synthetic-account"] &&
            [first[(__bridge id)kSecAttrAccessGroup] isEqualToString:@"synthetic-group"] &&
            [first[(__bridge id)kSecClass] isEqual:(__bridge id)kSecClassGenericPassword] &&
            [first[(__bridge id)kSecAttrSynchronizable] isEqual:@NO] &&
            second[(__bridge id)kSecAttrAccount] == nil &&
            second[(__bridge id)kSecAttrAccessGroup] == nil && !firstContext.interactionNotAllowed;
        NSMutableDictionary *existence = OrotLocalPasswordQuery(@"synthetic-service", nil, nil);
        OrotAttachKeychainAuthentication(existence, nil, YES);
        LAContext *existenceContext = existence[contextKey];
        passed = passed && [existenceContext isKindOfClass:[LAContext class]] &&
                 existenceContext.interactionNotAllowed && existenceContext != firstContext &&
                 existenceContext != secondContext;

        printf("keychain-fresh-contexts-and-prompt=%s\n", passed ? "pass" : "fail");
        return passed ? 0 : 1;
    }
}
