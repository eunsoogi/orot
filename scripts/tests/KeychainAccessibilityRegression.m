// Inspect the same first-party mapping used by the device credential writer.
#import "DeviceKeychainQuery.h"

int main(void) {
    @autoreleasepool {
        BOOL passed = OrotPasswordAccessibility(@"AccessibleWhenUnlocked") ==
                          kSecAttrAccessibleWhenUnlocked &&
                      OrotPasswordAccessibility(@"AccessibleAfterFirstUnlock") ==
                          kSecAttrAccessibleAfterFirstUnlock &&
                      OrotPasswordAccessibility(@"AccessibleWhenUnlockedThisDeviceOnly") ==
                          kSecAttrAccessibleWhenUnlockedThisDeviceOnly &&
                      OrotPasswordAccessibility(@"AccessibleAfterFirstUnlockThisDeviceOnly") ==
                          kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly &&
                      OrotPasswordAccessibility(@"AccessibleAlways") == NULL &&
                      OrotPasswordAccessibility(@"unknown") == NULL;
        printf("keychain-accessibility-values=%s\n", passed ? "pass" : "fail");
        return passed ? 0 : 1;
    }
}
