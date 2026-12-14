// Included by the private typed factory, never a raw RN execution module.
#include "OrotTypedComposerProgram.h"

class ProductionComposerSession final
    : public jsi::HostObject,
      public std::enable_shared_from_this<ProductionComposerSession> {
    using Operation = TypedComposerWorkerOperation;
    using WeakCallback = std::weak_ptr<CallbackWrapper>;
    using Outcome = orot::litert::PublicLiteratureWorkerOutcome;

  public:
    ProductionComposerSession(std::shared_ptr<Operation> operation,
                              std::shared_ptr<CallInvoker> invoker)
        : operation_(std::move(operation)), invoker_(std::move(invoker)) {}

    jsi::Value get(Runtime &runtime, const jsi::PropNameID &name) override {
        const auto key = name.utf8(runtime);
        if (key == "pressedDraft")
            return jsi::String::createFromUtf8(runtime, operation_->PressedDraft());
        if (key != "retire" && key != "current" && key != "begin" && key != "start" &&
            key != "bindSearch" && key != "publish" && key != "takeVerifiedStop" &&
            key != "runSignedGraph")
            return jsi::Value::undefined();
        const auto weak = weak_from_this();
        return jsi::Function::createFromHostFunction(
            runtime, name, 5,
            [weak, key](Runtime &rt, const jsi::Value &, const jsi::Value *args,
                        size_t count) -> jsi::Value {
                if (auto self = weak.lock())
                    return self->Invoke(rt, key, args, count);
                return jsi::Value::undefined();
            });
    }

  private:
    static bool Function(Runtime &runtime, const jsi::Value &value) {
        return value.isObject() && value.getObject(runtime).isFunction(runtime);
    }

    WeakCallback Once(Runtime &runtime, const jsi::Value &value) {
        return CallbackWrapper::createWeak(value.getObject(runtime).getFunction(runtime), runtime,
                                           invoker_);
    }

    // Consume the native callback before entering JS; reentrant Stop cannot reuse it.
    static bool Reply(WeakCallback &callback, Runtime &runtime, jsi::Value value) noexcept {
        auto live = callback.lock();
        callback.reset();
        if (!live)
            return false;
        try {
            live->destroy();
            live->callback().call(runtime, std::move(value));
            return true;
        } catch (...) {
            return false;
        }
    }

    jsi::Value Invoke(Runtime &runtime, const std::string &key, const jsi::Value *args,
                      size_t count) {
        if (key == "retire" && count == 0) {
            Retire();
            return jsi::Value::undefined();
        }
        if (key == "current" && count == 0)
            return jsi::Value(operation_->IsCurrent(runtime) && !retired_);
        if (retired_ || !operation_->IsCurrent(runtime))
            return jsi::Value(false);
        if (key == "runSignedGraph" && count == 1 && args[0].isObject())
            return RunSignedGraph(runtime, args[0].getObject(runtime));
        if (key == "begin" && count == 1 && prepare_.expired() && Function(runtime, args[0])) {
            prepare_ = Once(runtime, args[0]);
            if (operation_->Prepare(runtime, [weak = weak_from_this()](Runtime &rt, bool ok) {
                    if (auto self = weak.lock(); self && !Reply(self->prepare_, rt, jsi::Value(ok)))
                        self->Retire();
                }))
                return jsi::Value(true);
            Drop(prepare_);
            return jsi::Value(false);
        }
        if (key == "start" && count == 5 && args[0].isString() && args[1].isString() &&
            args[2].isNumber() && args[3].isString() && Function(runtime, args[4]))
            return jsi::Value(Start(runtime, args));
        if (key == "bindSearch" && count == 2 && args[0].isString() && args[1].isString())
            return jsi::Value(BindSearch(args[0].getString(runtime).utf8(runtime),
                                         args[1].getString(runtime).utf8(runtime)));
        if (key == "publish" && count == 2 && args[0].isObject() && Function(runtime, args[1]))
            return jsi::Value(Publish(runtime, args));
        if (key == "takeVerifiedStop" && count == 0 && verified_ && !answered_) {
            answered_ = true;
            return jsi::String::createFromUtf8(runtime, decoded_->text);
        }
        return jsi::Value(false);
    }

    jsi::Value RunSignedGraph(Runtime &runtime, const jsi::Object &cancelSignal) {
        const auto record = RuntimeRegistration(runtime);
        if (ranGraph_ || !record || !record->graphCapsule ||
            !operation_->HasIssuedSelection(runtime))
            return jsi::Value::undefined();
        ranGraph_ = true;
        return record->graphCapsule->runSelected.call(
            runtime, jsi::Object::createFromHostObject(runtime, shared_from_this()), cancelSignal);
    }

    bool Start(Runtime &runtime, const jsi::Value *args) {
        const auto tokens = args[2].getNumber();
        if (!ranGraph_ || began_ || !(tokens >= 1 && tokens <= 4096) ||
            tokens != static_cast<int>(tokens))
            return false;
        began_ = true;
        orot::litert::PublicLiteratureNativeProgram program{};
        if (!MakeComposerNativeProgram(args[0].getString(runtime).utf8(runtime),
                                       args[1].getString(runtime).utf8(runtime),
                                       static_cast<int>(tokens), decoded_, program))
            return false;
        program.owned_prompt = args[3].getString(runtime).utf8(runtime);
        offered_ = Once(runtime, args[4]);
        const auto weak = weak_from_this();
        if (!operation_->Start(
                runtime, std::move(program),
                [weak](Runtime &rt, const orot::litert::PublicLiteratureNativePending &pending) {
                    if (auto self = weak.lock()) {
                        self->call_ =
                            std::to_string(pending.call) + ":" + std::to_string(pending.generation);
                        jsi::Object result(rt);
                        result.setProperty(rt, "callId",
                                           jsi::String::createFromUtf8(rt, self->call_));
                        result.setProperty(rt, "arguments",
                                           jsi::String::createFromUtf8(rt, pending.arguments));
                        if (!Reply(self->offered_, rt, std::move(result)))
                            self->Retire();
                    }
                },
                [weak](Runtime &rt, Outcome outcome) {
                    if (auto self = weak.lock()) {
                        self->verified_ = outcome == Outcome::kVerifiedStop;
                        Reply(self->offered_, rt, jsi::Value(false));
                        if (!Reply(self->publication_, rt, jsi::Value(self->verified_)))
                            self->Retire();
                    }
                })) {
            Drop(offered_);
            return false;
        }
        return true;
    }

    bool BindSearch(std::string run, std::string key) {
        if (call_.empty() || run.empty() || key.empty() || run.size() > 1024 || key.size() > 1024)
            return false;
        if (run_.empty()) {
            run_ = std::move(run);
            operation_key_ = std::move(key);
            return true;
        }
        return run == run_ && key == operation_key_;
    }

    bool Publish(Runtime &runtime, const jsi::Value *args) {
        if (published_ || run_.empty())
            return false;
        // This verifier must be installed by a private, authenticated Graph
        // bootstrap, never by registerMountedReceiver or by the offer itself.
        const auto record = RuntimeRegistration(runtime);
        auto offer = args[0].getObject(runtime);
        if (!ranGraph_ || !record || !record->graphCapsule)
            return false;
        const auto exact = record->graphCapsule->verify.call(runtime, offer);
        if (!exact.isBool() || !exact.getBool())
            return false;
        published_ = true;
        publication_ = Once(runtime, args[1]);
        if (!operation_->Stage(runtime, offer, run_, operation_key_, call_)) {
            Drop(publication_);
            return false;
        }
        return true;
    }

    static void Drop(WeakCallback &callback) noexcept {
        if (auto live = callback.lock())
            live->destroy();
        callback.reset();
    }

    void Retire() noexcept {
        if (retired_)
            return;
        retired_ = true;
        operation_->Retire();
        Drop(prepare_);
        Drop(offered_);
        Drop(publication_);
    }

    std::shared_ptr<Operation> operation_;
    std::shared_ptr<CallInvoker> invoker_;
    std::shared_ptr<TypedComposerDecode> decoded_ = std::make_shared<TypedComposerDecode>();
    WeakCallback prepare_;
    WeakCallback offered_;
    WeakCallback publication_;
    std::string call_;
    std::string run_;
    std::string operation_key_;
    bool ranGraph_ = false;
    bool began_ = false;
    bool retired_ = false;
    bool verified_ = false;
    bool published_ = false;
    bool answered_ = false;
};

// The mounted application only gets lifecycle/entry, never worker dispatch,
// source publication, receipt verification or result readback primitives.
class MountedComposerLifecycle final : public jsi::HostObject {
  public:
    explicit MountedComposerLifecycle(std::shared_ptr<ProductionComposerSession> inner)
        : inner_(std::move(inner)) {}

    jsi::Value get(Runtime &rt, const jsi::PropNameID &name) override {
        const auto key = name.utf8(rt);
        if (key == "pressedDraft" || key == "current" || key == "retire" || key == "begin" ||
            key == "runSignedGraph")
            return inner_->get(rt, name);
        return jsi::Value::undefined();
    }

  private:
    std::shared_ptr<ProductionComposerSession> inner_;
};

void InstallProductionComposerReceiver(Runtime &runtime) {
    InstallTypedConversationReceiver(
        runtime, [](Runtime &rt, std::shared_ptr<TypedComposerWorkerOperation> operation,
                    const jsi::Function &callback) {
            auto owner = RuntimeRegistration(rt);
            auto client = owner && owner->graphCapsule ? owner->conversationClient : nullptr;
            auto mounted = client ? client->receive.lock() : nullptr;
            if (!mounted || !client->live.load(std::memory_order_acquire) || !operation)
                return;
            auto inner = std::make_shared<ProductionComposerSession>(std::move(operation),
                                                                     mounted->jsInvokerPtr());
            callback.call(rt,
                          jsi::Object::createFromHostObject(
                              rt, std::make_shared<MountedComposerLifecycle>(std::move(inner))));
        });
}
