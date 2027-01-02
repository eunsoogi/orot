#import <SQLCipher/SQLCipher.h>
#ifdef OROT_JSC_HOST
#include "JSCRuntime.h"
#else
#include <hermes/hermes.h>
#endif
#include "CanonicalStorage/CanonicalRuntimeRegistry.hpp"
#include <dispatch/dispatch.h>
#include <cassert>
#include <cstdio>
#include <deque>

using namespace orot::storage;
class TestInvoker final : public facebook::react::CallInvoker {
  public:
    void invokeAsync(facebook::react::CallFunc &&func) noexcept override {
        std::lock_guard guard(lock_);
        queue_.push_back(std::move(func));
    }
    void invokeSync(facebook::react::CallFunc &&) override { assert(false); }
    void drain(jsi::Runtime &rt) {
        decltype(queue_) next;
        {
            std::lock_guard guard(lock_);
            next.swap(queue_);
        }
        for (auto &work : next)
            work(rt);
    }

  private:
    std::mutex lock_;
    std::deque<facebook::react::CallFunc> queue_;
};
struct Runtime {
#ifdef OROT_JSC_HOST
    std::unique_ptr<jsi::Runtime> runtime = facebook::jsc::makeJSCRuntime();
#else
    std::unique_ptr<jsi::Runtime> runtime = facebook::hermes::makeHermesRuntime();
#endif
    std::shared_ptr<TestInvoker> invoker = std::make_shared<TestInvoker>();
    std::shared_ptr<std::atomic<bool>> alive = std::make_shared<std::atomic<bool>>(true);
    CanonicalRuntimeRegistry::Token token;
    std::shared_ptr<CanonicalRuntimeHolder> holder;
    explicit Runtime(CanonicalRuntimeRegistry &registry) : token(registry.token()) {
        holder = std::make_shared<CanonicalRuntimeHolder>(
            *runtime, invoker, alive, "/tmp",
            [&registry, token = token] { return registry.admit(token); },
            [&registry, token = token](std::function<void()> work) {
                return registry.whenAdmitted(token, std::move(work));
            },
            [&registry] { registry.notifyProgress(); });
        registry.activate(token, holder);
    }
    void drain() { invoker->drain(*runtime); }
};
int main() {
    CanonicalRuntimeRegistry registry;
    auto queue = dispatch_queue_create("orot.synthetic.registry", DISPATCH_QUEUE_SERIAL);
    Runtime old(registry);
    sqlite3 *db = nullptr;
    sqlite3_stmt *held = nullptr;
    std::shared_ptr<CanonicalConnectionOwner> actual;
    assert(old.holder->requestCanonicalTransfer([&](auto &opening) {
        assert(opening.consume());
        assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
        assert(sqlite3_prepare_v2(db, "SELECT 1", -1, &held, nullptr) == SQLITE_OK);
        actual = std::make_shared<CanonicalConnectionOwner>(db);
        const auto owner = actual;
        assert(old.holder->holdCanonicalConnection(owner, [owner, queue, &registry] {
            owner->retire();
            dispatch_async(queue, ^{
              (void)owner->closeOnWorker();
              registry.notifyProgress();
            });
        }));
    }));
    old.drain();
    assert(actual && !actual->physicallyClosed());
    Runtime next(registry);
    dispatch_sync(queue, ^{
                  });
    assert(!actual->physicallyClosed()); // SQLITE_BUSY, held exact old statement.
    int admitted = 0;
    assert(next.holder->requestCanonicalTransfer([&](auto &opening) {
        assert(opening.consume());
        ++admitted;
        assert(actual->physicallyClosed());
        next.holder->releaseRetiredCanonicalAttempt();
    }));
    next.drain();
    assert(admitted == 0);
    assert(sqlite3_finalize(held) == SQLITE_OK);
    old.holder->retryRetiredClose();
    dispatch_sync(queue, ^{
                  });
    next.drain();
    assert(admitted == 1 && actual->physicallyClosed());
    // Queued but never entered callback is canceled by the next runtime.
    int stale = 0;
    assert(next.holder->requestCanonicalTransfer([&](auto &) { ++stale; }));
    Runtime third(registry);
    next.drain();
    assert(stale == 0);
    int latest = 0;
    assert(third.holder->requestCanonicalTransfer([&](auto &opening) {
        assert(opening.consume());
        ++latest;
        third.holder->releaseRetiredCanonicalAttempt();
    }));
    third.drain();
    assert(latest == 1);
    registry.retire(third.token);
    std::puts("PASS real RN JSI runtime handoff waits for exact physical close including "
              "SQLITE_BUSY; stale queued open canceled");
}
