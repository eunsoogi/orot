#pragma once

#include "CanonicalJsiExecutor.hpp"
#include "CanonicalLocalOwnership.hpp"

namespace orot::storage {

// Bind the narrow, actual app SqlDatabase surface to the exact native owner.
// A query never executes on another connection and results carry no key or path.
class CanonicalJsiFacade final : public std::enable_shared_from_this<CanonicalJsiFacade> {
  public:
    using Copy = std::function<CanonicalJsiExecutor::Work(jsi::Runtime &, const jsi::Object &)>;
    CanonicalJsiFacade(std::shared_ptr<CanonicalConnectionOwner> owner,
                       std::shared_ptr<CanonicalJsiExecutor> executor,
                       std::function<void()> queueClose, Copy copy = {})
        : owner_(std::move(owner)), executor_(std::move(executor)),
          queueClose_(std::move(queueClose)), copy_(std::move(copy)) {}

    jsi::Object bind(jsi::Runtime &rt) {
        auto self = shared_from_this();
        jsi::Object object(rt);
        object.setNativeState(rt, std::make_shared<CanonicalFacadeState>(owner_));
        bindMethod(rt, object, "execute", 2, [self](auto &runtime, const auto *args, size_t count) {
            if (!self->owner_->live())
                throw std::runtime_error("The database is closed.");
            const auto [query, values] = readSql(runtime, args, count);
            auto ticket = std::make_shared<CanonicalConnectionOwner::UnscopedTicket>(
                self->owner_->reserveUnscoped());
            if (!*ticket)
                throw SqliteError(SQLITE_MISUSE);
            return self->executor_->submit(runtime, [owner = self->owner_, ticket, query, values] {
                return projectQuery(owner->executeUnscoped(std::move(*ticket), query, values));
            });
        });
        bindMethod(rt, object, "executeSync", 2,
                   [self](auto &runtime, const auto *args, size_t count) -> jsi::Value {
                       const auto [query, values] = readSql(runtime, args, count);
                       if (!self->executor_->current(runtime))
                           throw SqliteError(SQLITE_MISUSE);
                       auto ticket = self->owner_->reserveUnscoped();
                       if (!ticket)
                           throw SqliteError(SQLITE_MISUSE);
                       return sqlResult(runtime, self->owner_->executeUnscoped(std::move(ticket),
                                                                               query, values));
                   });
        bindMethod(rt, object, "beginOwnedTransaction", 0,
                   [self](auto &runtime, const auto *, size_t count) {
                       requireNoArguments(count);
                       if (!self->executor_->current(runtime))
                           throw SqliteError(SQLITE_MISUSE);
                       auto lease = self->owner_->reserveTransaction();
                       const std::weak_ptr<CanonicalJsiFacade> weak = self;
                       return self->executor_->submit(runtime, [owner = self->owner_, weak, lease] {
                           const bool began = lease && owner->begin(lease);
                           return [weak, lease, began](jsi::Runtime &target) -> jsi::Value {
                               const auto exact = weak.lock();
                               if (!began || !exact)
                                   return jsi::Value::null();
                               return exact->bindTransaction(target, lease);
                           };
                       });
                   });
        bindMethod(rt, object, "selectOwnedTransactions", 0,
                   [self](auto &runtime, const auto *, size_t count) {
                       requireNoArguments(count);
                       // Every operation already uses the native owner gate. Confirm this
                       // exact runtime and live owner rather than toggle driver internals.
                       if (!self->executor_->current(runtime) || !self->owner_->live())
                           throw SqliteError(SQLITE_MISUSE);
                       return jsi::Value::undefined();
                   });
        bindMethod(rt, object, "closeOwnedPhysical", 0,
                   [self](auto &runtime, const auto *, size_t count) {
                       requireNoArguments(count);
                       self->owner_->retire();
                       return self->executor_->submit(runtime, [owner = self->owner_] {
                           checkSqlite(owner->closeOnWorker());
                           return [](jsi::Runtime &) { return jsi::Value::undefined(); };
                       });
                   });
        bindMethod(rt, object, "interrupt", 0, [self](auto &runtime, const auto *, size_t count) {
            requireNoArguments(count);
            if (!self->executor_->current(runtime))
                throw SqliteError(SQLITE_MISUSE);
            self->owner_->interrupt();
            return jsi::Value::undefined();
        });
        if (copy_)
            bindMethod(rt, object, "copyEncryptedTo", 1,
                       [self](auto &runtime, const auto *args, size_t count) {
                           if (count != 1 || !args[0].isObject() ||
                               !self->executor_->current(runtime))
                               throw SqliteError(SQLITE_MISUSE);
                           return self->executor_->submit(
                               runtime, self->copy_(runtime, args[0].getObject(runtime)));
                       });
        return object;
    }

  private:
    using Lease = CanonicalConnectionOwner::Lease;
    using Work = std::function<jsi::Value(jsi::Runtime &, const jsi::Value *, size_t)>;
    using Gate = CanonicalConnectionOwner::Gate;
    struct Scope {
        Lease lease;
        bool settled = false;
    };

    static void requireNoArguments(size_t count) {
        if (count)
            throw SqliteError(SQLITE_MISUSE);
    }
    static bool readIntent(const jsi::Value *args, size_t count) {
        if (count != 1 || !args[0].isBool())
            throw SqliteError(SQLITE_MISUSE);
        return args[0].getBool();
    }
    static std::pair<std::string, std::vector<Value>>
    readSql(jsi::Runtime &rt, const jsi::Value *args, size_t count) {
        if (count < 1 || count > 2 || !args[0].isString())
            throw SqliteError(SQLITE_MISUSE);
        return {args[0].getString(rt).utf8(rt),
                count == 2 ? sqlParameters(rt, args[1]) : std::vector<Value>{}};
    }
    static void bindMethod(jsi::Runtime &rt, jsi::Object &object, const char *name,
                           unsigned int arity, Work work) {
        object.setProperty(rt, name,
                           jsi::Function::createFromHostFunction(
                               rt, jsi::PropNameID::forAscii(rt, name), arity,
                               [work = std::move(work)](jsi::Runtime &runtime, const jsi::Value &,
                                                        const jsi::Value *args, size_t count) {
                                   return work(runtime, args, count);
                               }));
    }
    static CanonicalJsiExecutor::Project projectQuery(QueryResult result) {
        return [result = std::move(result)](jsi::Runtime &rt) -> jsi::Value {
            return sqlResult(rt, result);
        };
    }
    static jsi::Object projectSettlement(jsi::Runtime &rt, Gate::Result result) {
        const char *outcome = "unconfirmed";
        if (result.settlement == Gate::Settlement::Committed)
            outcome = "committed";
        if (result.settlement == Gate::Settlement::RolledBack)
            outcome = "rolled_back";
        jsi::Object receipt(rt);
        receipt.setProperty(rt, "outcome", outcome);
        receipt.setProperty(rt, "controlCode", result.controlCode);
        return receipt;
    }
    static Gate::Intent requested(bool commit) {
        return commit ? Gate::Intent::Commit : Gate::Intent::Rollback;
    }

    jsi::Object bindTransaction(jsi::Runtime &rt, const Lease &lease) {
        auto self = shared_from_this();
        auto scope = std::make_shared<Scope>(Scope{lease});
        jsi::Object object(rt);
        bindMethod(rt, object, "execute", 2,
                   [self, scope](auto &runtime, const auto *args, size_t count) {
                       const auto [query, values] = readSql(runtime, args, count);
                       auto receipt = self->owner_->reserveQuery(scope->lease);
                       if (!receipt)
                           throw SqliteError(SQLITE_MISUSE);
                       return self->executor_->submit(
                           runtime, [owner = self->owner_, scope, receipt, query, values] {
                               return projectQuery(owner->executeTransaction(scope->lease, *receipt,
                                                                             query, values));
                           });
                   });
        bindMethod(rt, object, "finish", 1,
                   [self, scope](auto &runtime, const auto *args, size_t count) {
                       if (!self->executor_->current(runtime) ||
                           !self->owner_->seal(scope->lease, requested(readIntent(args, count))))
                           throw SqliteError(SQLITE_MISUSE);
                       return self->executor_->submit(runtime, [owner = self->owner_, scope] {
                           const auto result = owner->settle(scope->lease);
                           return [scope, result](jsi::Runtime &target) -> jsi::Value {
                               scope->settled = result.settlement != Gate::Settlement::None;
                               return projectSettlement(target, result);
                           };
                       });
                   });
        bindMethod(
            rt, object, "finishSync", 1,
            [self, scope](auto &runtime, const auto *args, size_t count) -> jsi::Value {
                if (!self->executor_->current(runtime) ||
                    !self->owner_->seal(scope->lease, requested(readIntent(args, count)), true))
                    throw SqliteError(SQLITE_MISUSE);
                const auto result = self->owner_->settle(scope->lease);
                scope->settled = result.settlement != Gate::Settlement::None;
                return projectSettlement(runtime, result);
            });
        bindMethod(rt, object, "release", 0, [self, scope](auto &, const auto *, size_t count) {
            requireNoArguments(count);
            // Unconfirmed transaction control cannot release a successor;
            // the exact connection is retired and physically closed instead.
            if (!scope->settled) {
                self->owner_->retire();
                self->queueClose_();
            }
            return jsi::Value::undefined();
        });
        return object;
    }

    const std::shared_ptr<CanonicalConnectionOwner> owner_;
    const std::shared_ptr<CanonicalJsiExecutor> executor_;
    const std::function<void()> queueClose_;
    const Copy copy_;
};

} // namespace orot::storage
