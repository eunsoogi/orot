#pragma once

#import <Foundation/Foundation.h>
#import <Security/Security.h>

NS_ASSUME_NONNULL_BEGIN

/// Reads a service's existing item, including its stored account, without mutation.
OSStatus OrotReadDevicePassword(NSString *service, NSString *_Nullable accessGroup,
                                NSString *prompt, NSDictionary *_Nullable *_Nonnull result);

/// Returns the Security status; a protected item may exist without permitting access.
OSStatus OrotFindDevicePassword(NSString *service, NSString *_Nullable accessGroup);

/// Explicit caller-owned replacement of a service's local password.
OSStatus OrotWriteDevicePassword(NSString *service, NSString *account, NSString *password,
                                 NSString *_Nullable accessGroup, NSString *accessibility);

OSStatus OrotRemoveDevicePassword(NSString *service, NSString *_Nullable accessGroup);

NS_ASSUME_NONNULL_END
