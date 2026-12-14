// Included only by the typed iPhoneOS factory inside the existing JSI runtime.
@interface ComposerGlassActionView : UIView
+ (BOOL)hasVerifiedTypedRuntime;
@end

namespace {
class TypedConversationStartup final : public TurboModule {
  public:
    explicit TypedConversationStartup(std::shared_ptr<CallInvoker> invoker)
        : TurboModule("OrotTypedConversationComposerCapability", std::move(invoker)) {
        methodMap_["isReceiverInstalled"] = {0, &Installed};
        methodMap_["registerMountedReceiver"] = {2, &Register};
    }

  private:
    static jsi::Value Installed(Runtime &runtime, TurboModule &, const jsi::Value *, size_t n) {
        auto owner = RuntimeRegistration(runtime);
        return jsi::Value(n == 0 && owner && static_cast<bool>(owner->conversation) &&
                          owner->graphCapsule && [ComposerGlassActionView hasVerifiedTypedRuntime]);
    }

    static jsi::Value Register(Runtime &runtime, TurboModule &module, const jsi::Value *args,
                               size_t count) {
        auto owner = RuntimeRegistration(runtime);
        if (!owner || !owner->conversation || !owner->graphCapsule ||
            ![ComposerGlassActionView hasVerifiedTypedRuntime] || owner->conversationClient ||
            count != 2 || !args[0].isNumber() || !args[1].isObject() ||
            !args[1].getObject(runtime).isFunction(runtime))
            return jsi::Value::undefined();
        const double raw = args[0].getNumber();
        if (!(raw > 0 && raw <= INT32_MAX) || raw != static_cast<int32_t>(raw))
            return jsi::Value::undefined();
        auto entry = std::make_shared<MountedConversationClient>();
        entry->tag = static_cast<NSInteger>(raw);
        entry->receive =
            CallbackWrapper::createWeak(args[1].getObject(runtime).getFunction(runtime), runtime,
                                        static_cast<TypedConversationStartup &>(module).jsInvoker_);
        owner->conversationClient = entry;
        return jsi::Function::createFromHostFunction(
            runtime, jsi::PropNameID::forAscii(runtime, "unregisterMountedReceiver"), 0,
            [weak = std::weak_ptr<MountedConversationClient>(entry)](
                Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
                auto record = RuntimeRegistration(rt);
                auto held = weak.lock();
                if (record && held && held == record->conversationClient) {
                    held->live.store(false, std::memory_order_release);
                    if (held->disconnect)
                        held->disconnect();
                    if (auto callback = held->receive.lock())
                        callback->destroy();
                    record->conversationClient.reset();
                }
                return jsi::Value::undefined();
            });
    }
};

std::shared_ptr<TurboModule> MakeTypedConversationStartup(std::shared_ptr<CallInvoker> invoker) {
    return std::make_shared<TypedConversationStartup>(std::move(invoker));
}
} // namespace
