#define __STDC_WANT_LIB_EXT1__ 1
#include <string.h>
#import "OfficialCanonicalModule.h"
#include "CanonicalRuntimeRegistry.hpp"
#include "OfficialAuxiliaryOpen.h"

namespace {
orot::storage::CanonicalRuntimeRegistry runtimeRegistry;
}

@implementation OrotStorageTurboModule
+ (BOOL)requiresMainQueueSetup {
    return NO;
}
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
    return std::make_shared<facebook::react::ObjCTurboModule>(params);
}
@end

@implementation OrotOfficialStorage {
    std::mutex _runtimeLock;
    std::shared_ptr<std::atomic<bool>> _alive;
    std::shared_ptr<orot::storage::CanonicalRuntimeHolder> _holder;
    orot::storage::CanonicalRuntimeRegistry::Token _token;
}
RCT_EXPORT_MODULE(OrotOfficialStorage)

- (void)installJSIBindingsWithRuntime:(facebook::jsi::Runtime &)runtime
                          callInvoker:
                              (const std::shared_ptr<facebook::react::CallInvoker> &)invoker {
    NSURL *library = [[NSFileManager defaultManager] URLsForDirectory:NSLibraryDirectory
                                                            inDomains:NSUserDomainMask]
                         .firstObject;
    if (!library.isFileURL)
        return;
    auto alive = std::make_shared<std::atomic<bool>>(true);
    const auto token = runtimeRegistry.token();
    auto holder = std::make_shared<orot::storage::CanonicalRuntimeHolder>(
        runtime, invoker, alive, library.path.fileSystemRepresentation,
        [token] { return runtimeRegistry.admit(token); },
        [token](std::function<void()> continuation) {
            return runtimeRegistry.whenAdmitted(token, std::move(continuation));
        },
        [] { runtimeRegistry.notifyProgress(); });
    {
        std::lock_guard lock(_runtimeLock);
        if (_alive)
            _alive->store(false);
        _alive = alive;
        _token = token;
        _holder = holder;
    }
    runtimeRegistry.activate(token, holder);
    OrotInstallOfficialCanonicalDatabaseFactory(runtime, holder);
    namespace jsi = facebook::jsi;
    jsi::Object driver(runtime);
    driver.setProperty(runtime, "libraryPath",
                       jsi::String::createFromUtf8(runtime, holder->folder()));
    driver.setProperty(runtime, "open",
                       jsi::Function::createFromHostFunction(
                           runtime, jsi::PropNameID::forAscii(runtime, "open"), 1,
                           [holder](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                                    size_t count) -> jsi::Value {
                               if (count != 1 || !args[0].isObject())
                                   throw orot::storage::SqliteError(SQLITE_MISUSE);
                               return orot::storage::openAuxiliary(rt, holder,
                                                                   args[0].getObject(rt));
                           }));
    runtime.global().setProperty(runtime, "__orotOfficialStorage", std::move(driver));
}

- (std::shared_ptr<orot::storage::CanonicalRuntimeHolder>)orotInstalledRuntimeHolder {
    std::lock_guard lock(_runtimeLock);
    return _holder;
}

- (void)invalidate {
    orot::storage::CanonicalRuntimeRegistry::Token token;
    {
        std::lock_guard lock(_runtimeLock);
        if (_alive)
            _alive->store(false);
        token = std::move(_token);
        _holder.reset();
    }
    if (token)
        runtimeRegistry.retire(token);
}
@end
