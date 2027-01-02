#pragma once
#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTTurboModule.h>
#import <ReactCommon/RCTTurboModuleWithJSIBindings.h>
#include "OfficialCanonicalFactory.h"

@interface OrotOfficialStorage : NSObject <RCTBridgeModule, RCTTurboModule, RCTTurboModuleWithJSIBindings>
- (std::shared_ptr<orot::storage::CanonicalRuntimeHolder>)orotInstalledRuntimeHolder;
@end
