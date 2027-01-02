#import <TargetConditionals.h>
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTTurboModule.h>
#import <ReactCommon/RCTTurboModuleWithJSIBindings.h>
#include "NativeCacheOwnerFixture.h"
#import "CanonicalStorage/OfficialCanonicalModule.h"

// No class, module registration, or global binding exists in production or on
// a physical device. The factory takes no external paths, keys, or DB handles.
// React Native uses RCTTurboModule conformance to select the binding installation path.
@interface OrotNativeCacheTest
    : OrotStorageTurboModule <RCTBridgeModule, RCTTurboModule, RCTTurboModuleWithJSIBindings>
@end
@implementation OrotNativeCacheTest
RCT_EXPORT_MODULE(OrotNativeCacheTest)
- (void)installJSIBindingsWithRuntime:(facebook::jsi::Runtime &)runtime
                          callInvoker:
                              (const std::shared_ptr<facebook::react::CallInvoker> &)invoker {
    namespace jsi = facebook::jsi;
    runtime.global().setProperty(
        runtime, "__orotCreateNativeCacheFixture",
        jsi::Function::createFromHostFunction(
            runtime, jsi::PropNameID::forAscii(runtime, "__orotCreateNativeCacheFixture"), 0,
            [invoker](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t count) {
                if (count != 0)
                    throw std::runtime_error("No external fixture inputs accepted");
                return jsi::Value(orot_test::makeNativeCacheOwnerFixture(rt, invoker));
            }));
}
@end
#endif
