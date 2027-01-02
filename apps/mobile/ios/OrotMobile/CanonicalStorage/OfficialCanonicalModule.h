#pragma once
#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTTurboModule.h>
#import <ReactCommon/RCTTurboModuleWithJSIBindings.h>
#include "OfficialCanonicalFactory.h"

// Common Objective-C bridge construction only; subclasses own registration and JSI bindings.
@interface OrotStorageTurboModule : NSObject
+ (BOOL)requiresMainQueueSetup;
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params;
@end

@interface OrotOfficialStorage
    : OrotStorageTurboModule <RCTBridgeModule, RCTTurboModule, RCTTurboModuleWithJSIBindings>
- (std::shared_ptr<orot::storage::CanonicalRuntimeHolder>)orotInstalledRuntimeHolder;
@end
