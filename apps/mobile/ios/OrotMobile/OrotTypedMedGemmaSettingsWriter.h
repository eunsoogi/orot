// Included only by the typed-device factory implementation.
namespace orot::typed_settings {
struct WriterBinding {
    std::atomic_bool live{true};
    std::atomic_bool submitted{false};
    const NSInteger tag;

    explicit WriterBinding(NSInteger value) : tag(value) {}
};
} // namespace orot::typed_settings

namespace {
using jsi::Function;
using jsi::HostObject;
using jsi::PropNameID;
using jsi::Value;
using orot::typed_settings::WriterBinding;

struct WriterEntry {
    NSInteger tag;
    std::weak_ptr<CallbackWrapper> callback;
    std::weak_ptr<WriterBinding> bound;
};

std::shared_ptr<Registration> RuntimeRegistration(Runtime &runtime) {
    auto registration =
        std::static_pointer_cast<Registration>(runtime.getRuntimeData(kTypedSettingsRuntime));
    return registration && registration->lifetime->current.load(std::memory_order_acquire)
               ? registration
               : nullptr;
}

class ConfirmedReceipt final : public HostObject {
    struct Use {
        std::shared_ptr<Lifetime> runtime;
        std::shared_ptr<WriterBinding> binding;
        BOOL (^nativeCurrent)(void);
        void (^nativeFinish)(void);
        std::atomic_bool claimed{false};
        std::atomic_bool finished{false};

        Use(std::shared_ptr<Lifetime> owner, std::shared_ptr<WriterBinding> peer,
            BOOL (^current)(void), void (^finish)(void))
            : runtime(std::move(owner)), binding(std::move(peer)), nativeCurrent([current copy]),
              nativeFinish([finish copy]) {}

        bool current() const {
            return !finished.load(std::memory_order_acquire) &&
                   runtime->current.load(std::memory_order_acquire) &&
                   binding->live.load(std::memory_order_acquire) && nativeCurrent();
        }

        void finish() {
            if (!finished.exchange(true, std::memory_order_acq_rel)) {
                nativeFinish();
            }
        }

        ~Use() { finish(); }
    };
    std::shared_ptr<Use> use_;

  public:
    ConfirmedReceipt(std::shared_ptr<Lifetime> runtime, std::shared_ptr<WriterBinding> binding,
                     BOOL (^current)(void), void (^finish)(void))
        : use_(std::make_shared<Use>(std::move(runtime), std::move(binding), current, finish)) {}

    Value get(Runtime &runtime, const PropNameID &name) override {
        const auto key = name.utf8(runtime);
        if (key == "claim") {
            return Function::createFromHostFunction(
                runtime, name, 0,
                [use = use_](Runtime &rt, const Value &, const Value *, size_t) -> Value {
                    if (!use->current() || use->claimed.exchange(true, std::memory_order_acq_rel)) {
                        return Value::undefined();
                    }
                    return Function::createFromHostFunction(
                        rt, PropNameID::forAscii(rt, "current"), 0,
                        [use](Runtime &, const Value &, const Value *, size_t) -> Value {
                            return Value(use->current());
                        });
                });
        }
        if (key == "finish") {
            return Function::createFromHostFunction(
                runtime, name, 0,
                [use = use_](Runtime &, const Value &, const Value *, size_t) -> Value {
                    use->finish();
                    return Value::undefined();
                });
        }
        return Value::undefined();
    }
};

class TypedSettingsWriter final : public TurboModule {
  public:
    explicit TypedSettingsWriter(std::shared_ptr<CallInvoker> invoker)
        : TurboModule("OrotTypedMedGemmaSettingsWriter", std::move(invoker)) {
        methodMap_["registerWriter"] = {2, &Register};
    }

  private:
    static Value Register(Runtime &runtime, TurboModule &module, const Value *args, size_t count) {
        auto registration = RuntimeRegistration(runtime);
        if (!registration || count != 2 || !args[0].isNumber() || !args[1].isObject() ||
            !args[1].getObject(runtime).isFunction(runtime)) {
            return Value::undefined();
        }
        const double tag = args[0].getNumber();
        if (!(tag > 0 && tag <= INT32_MAX) || static_cast<int32_t>(tag) != tag ||
            registration->writer) {
            return Value::undefined();
        }
        auto &self = static_cast<TypedSettingsWriter &>(module);
        auto entry = std::make_shared<WriterEntry>();
        entry->tag = static_cast<NSInteger>(tag);
        entry->callback = CallbackWrapper::createWeak(
            args[1].getObject(runtime).getFunction(runtime), runtime, self.jsInvoker_);
        registration->writer = entry;
        return Function::createFromHostFunction(
            runtime, PropNameID::forAscii(runtime, "unregister"), 0,
            [weak = std::weak_ptr<WriterEntry>(entry)](Runtime &rt, const Value &, const Value *,
                                                       size_t) -> Value {
                auto record = RuntimeRegistration(rt);
                auto writer = weak.lock();
                if (record && writer && record->writer == writer) {
                    if (auto binding = writer->bound.lock()) {
                        DisconnectWriter(binding);
                    }
                    if (auto callback = writer->callback.lock()) {
                        callback->destroy();
                    }
                    record->writer.reset();
                }
                return Value::undefined();
            });
    }
};

std::shared_ptr<TurboModule> MakeTypedSettingsWriter(std::shared_ptr<CallInvoker> invoker) {
    return std::make_shared<TypedSettingsWriter>(std::move(invoker));
}
} // namespace

namespace orot::typed_settings {
std::shared_ptr<WriterBinding> ConnectWriter(RCTReactNativeFactory *factory, UIView *peer,
                                             NSInteger peerTag, void (^connected)(bool)) {
    auto delivery = CaptureSurface(factory, peer);
    if (!delivery || !connected) {
        return nullptr;
    }
    auto binding = std::make_shared<WriterBinding>(peerTag);
    void (^notify)(bool) = [connected copy];
    if (!DeliverSurfaceOnce(delivery, [binding, notify](Runtime &runtime) {
            auto registration = RuntimeRegistration(runtime);
            auto writer = registration ? registration->writer : nullptr;
            const bool paired = writer && writer->tag == binding->tag &&
                                !writer->callback.expired() && writer->bound.expired() &&
                                binding->live.load(std::memory_order_acquire);
            if (paired) {
                writer->bound = binding;
            }
            dispatch_async(dispatch_get_main_queue(), ^{
              notify(paired && binding->live.load(std::memory_order_acquire));
            });
        })) {
        return nullptr;
    }
    return binding;
}

void DisconnectWriter(const std::shared_ptr<WriterBinding> &binding) {
    if (binding) {
        binding->live.store(false, std::memory_order_release);
    }
}

bool DeliverConfirmed(const std::shared_ptr<WriterBinding> &binding, RCTReactNativeFactory *factory,
                      UIView *peer, BOOL (^current)(void), void (^finish)(void)) {
    if (!binding || !binding->live.load(std::memory_order_acquire) || !current || !finish ||
        !current()) {
        return false;
    }
    auto delivery = CaptureSurface(factory, peer);
    BOOL (^check)(void) = [current copy];
    void (^end)(void) = [finish copy];
    return DeliverSurfaceOnce(delivery, [binding, check, end](Runtime &runtime) {
        auto registration = RuntimeRegistration(runtime);
        auto writer = registration ? registration->writer : nullptr;
        auto callback = writer ? writer->callback.lock() : nullptr;
        if (!callback || writer->bound.lock() != binding ||
            !binding->live.load(std::memory_order_acquire) || !check() ||
            binding->submitted.exchange(true, std::memory_order_acq_rel)) {
            end();
            return;
        }
        auto receipt = jsi::Object::createFromHostObject(
            runtime,
            std::make_shared<ConfirmedReceipt>(registration->lifetime, binding, check, end));
        callback->callback().call(runtime, std::move(receipt));
    });
}
} // namespace orot::typed_settings
