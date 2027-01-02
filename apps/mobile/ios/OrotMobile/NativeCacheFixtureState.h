#pragma once
#include <TargetConditionals.h>
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
#include "NativeCacheTestTrace.h"
#include "CanonicalStorage/CanonicalJsiFacade.hpp"
namespace orot_test {
namespace jsi = facebook::jsi;
inline void require(bool condition, const char *message) {
    if (!condition)
        throw std::runtime_error(message);
}
struct Fixture final : jsi::NativeState {
    std::shared_ptr<orot::storage::CanonicalConnectionOwner> owner;
    std::shared_ptr<jsi::Object> raw;
    NativeCacheTrace trace;
    std::shared_ptr<facebook::react::CallInvoker> fixtureInvoker;
    std::shared_ptr<std::atomic<bool>> fixtureAlive;
    dispatch_queue_t queue;
    sqlite3 *fixtureDb = nullptr; // Synthetic test trace only.
    std::string directory, key;
    bool disposed = false;
    bool executionSubmitted = false;
    bool actionIssued = false, reopened = false;
    bool closeOwner();
    void drain() {
        dispatch_sync(queue, ^{
                      });
    }
    bool cleanup();
    bool verifyReopen(jsi::Runtime &runtime);
    ~Fixture() override;
};
std::shared_ptr<Fixture>
makeFixtureState(jsi::Runtime &runtime,
                 const std::shared_ptr<facebook::react::CallInvoker> &invoker);
} // namespace orot_test
#endif
