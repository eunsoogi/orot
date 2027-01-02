#pragma once

#include "CanonicalRuntimeHolder.hpp"
#include "SqliteJsiValues.hpp"
#include <dispatch/dispatch.h>
#include <map>

namespace orot::storage {

// The only transport here is React Native's public CallInvoker. Workers hold
// native values and numeric request identities, never a borrowed JSI value.
// The facade owns this executor on the original runtime; the worker references
// it weakly so an invalidated runtime can discard all promises with that facade.
class CanonicalJsiExecutor final : public std::enable_shared_from_this<CanonicalJsiExecutor> {
  public:
    using Project = std::function<jsi::Value(jsi::Runtime &)>;
    using Work = std::function<Project()>;

    CanonicalJsiExecutor(jsi::Runtime &runtime,
                         std::shared_ptr<CanonicalRuntimeHolder::Invoker> invoker,
                         CanonicalRuntimeHolder::StillCurrent current, dispatch_queue_t worker)
        : runtime_(&runtime), invoker_(std::move(invoker)), current_(std::move(current)),
          worker_(worker) {}

    jsi::Value submit(jsi::Runtime &runtime, Work work) {
        if (&runtime != runtime_ || !current_())
            throw SqliteError(SQLITE_MISUSE);
        auto self = shared_from_this();
        auto factory = jsi::Function::createFromHostFunction(
            runtime, jsi::PropNameID::forAscii(runtime, "canonicalDatabaseWork"), 2,
            [self, work = std::move(work)](jsi::Runtime &rt, const jsi::Value &,
                                           const jsi::Value *args,
                                           std::size_t count) mutable -> jsi::Value {
                if (count != 2 || !self->current_())
                    throw SqliteError(SQLITE_MISUSE);
                const auto id = ++self->next_;
                self->pending_.emplace(id, Promise{args[0].getObject(rt).getFunction(rt),
                                                   args[1].getObject(rt).getFunction(rt)});
                self->dispatch(id, std::move(work));
                return jsi::Value::undefined();
            });
        auto promise = runtime.global()
                           .getPropertyAsFunction(runtime, "Promise")
                           .callAsConstructor(runtime, factory)
                           .getObject(runtime);
        promise.setNativeState(runtime, std::make_shared<PendingState>(self));
        return promise;
    }

    // Sync calls remain synchronous only when their existing admission slot
    // already permits them; the connection owner serializes physical access.
    bool current(jsi::Runtime &runtime) const { return &runtime == runtime_ && current_(); }

  private:
    struct Promise {
        jsi::Function resolve;
        jsi::Function reject;
    };
    struct PendingState final : jsi::NativeState {
        explicit PendingState(std::shared_ptr<CanonicalJsiExecutor> value)
            : executor(std::move(value)) {}
        std::shared_ptr<CanonicalJsiExecutor> executor;
    };
    void dispatch(uint64_t id, Work work) {
        const std::weak_ptr<CanonicalJsiExecutor> weak = shared_from_this();
        auto invoker = invoker_;
        auto current = current_;
        dispatch_async(worker_, ^{
          Project project;
          int error = SQLITE_OK;
          std::string message;
          // A stale executor may discard native work altogether. Exact
          // transaction/close retirement is managed by its retained owner.
          if (!current())
              error = SQLITE_INTERRUPT;
          else {
              try {
                  project = work();
              } catch (const SqliteError &failure) {
                  error = failure.code();
                  message = failure.what();
              } catch (...) {
                  error = SQLITE_ERROR;
              }
          }
          invoker->invokeAsync([weak, id, project = std::move(project), error,
                                message = std::move(message)](jsi::Runtime &rt) mutable {
              const auto self = weak.lock();
              if (!self || !self->current(rt))
                  return;
              self->complete(rt, id, std::move(project), error, message);
          });
        });
    }

    void complete(jsi::Runtime &runtime, uint64_t id, Project project, int error,
                  const std::string &message) {
        auto entry = pending_.extract(id);
        if (entry.empty())
            return;
        auto &promise = entry.mapped();
        try {
            if (error != SQLITE_OK || !project) {
                auto failure =
                    runtime.global()
                        .getPropertyAsFunction(runtime, "Error")
                        .callAsConstructor(
                            runtime,
                            jsi::String::createFromUtf8(
                                runtime, message.empty() ? SqliteError(error).what() : message));
                promise.reject.call(runtime, std::move(failure));
                return;
            }
            promise.resolve.call(runtime, project(runtime));
        } catch (const jsi::JSError &failure) {
            promise.reject.call(runtime, failure.value());
        }
    }

    jsi::Runtime *const runtime_;
    const std::shared_ptr<CanonicalRuntimeHolder::Invoker> invoker_;
    const CanonicalRuntimeHolder::StillCurrent current_;
    const dispatch_queue_t worker_;
    uint64_t next_ = 0;
    std::map<uint64_t, Promise> pending_; // Original runtime only.
};

} // namespace orot::storage
