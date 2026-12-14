// Included inside the private typed-factory namespace, after runtime/surface ownership.
// No TurboModule, JNI method, public JSON sink, or JS-approvable permission.
class SelectedGraphPublication final {
    using Offered = orot::litert::PublicLiteratureNativePending;
    using Worker = orot::litert::PublicLiteratureWorker;
    using Completion = orot::litert::NativePublicLiteratureCompletion;

    struct Fence {
        std::weak_ptr<SurfaceDelivery> surface;
        std::shared_ptr<Lifetime> runtime;
        const Offered offered;
        std::string bytes;
        std::atomic_bool revoked{false};
        mutable std::atomic_bool taken{false};
        std::atomic_bool replayed{false};

        Fence(const std::shared_ptr<SurfaceDelivery> &source, Offered exact)
            : surface(source), runtime(source->lifetime), offered(std::move(exact)) {}

        bool Live() const noexcept {
            const auto source = surface.lock();
            return source && !revoked.load(std::memory_order_acquire) &&
                   runtime->current.load(std::memory_order_acquire) &&
                   !source->cancelled.load(std::memory_order_acquire);
        }

        static bool Current(const void *opaque) noexcept {
            return static_cast<const Fence *>(opaque)->Live();
        }

        static bool Take(const void *opaque, const OrotToolReceiverV2 *receiver,
                         uint64_t generation, uint64_t call, std::string_view args,
                         std::string &out) noexcept {
            const auto &self = *static_cast<const Fence *>(opaque);
            if (!self.Live() || self.replayed.load(std::memory_order_acquire) || !receiver ||
                receiver != self.offered.receiver || generation != self.offered.generation ||
                call != self.offered.call || args != self.offered.arguments ||
                self.taken.exchange(true, std::memory_order_acq_rel))
                return false;
            try {
                out = self.bytes;
            } catch (...) {
                return false;
            }
            if (!self.Live()) {
                out.clear();
                return false;
            }
            return true;
        }
    };

  public:
    // Constructed only by the private selected conversation receiver once the
    // original native worker delivers its exact offer. IDs bind a known Graph
    // request; they do not create a native scene, consent, or worker.
    SelectedGraphPublication(jsi::Runtime &runtime, const std::shared_ptr<SurfaceDelivery> &origin,
                             Worker worker, Offered pending, std::string run, std::string operation,
                             std::string call_label)
        : registration_(RuntimeRegistration(runtime)),
          fence_(std::make_shared<Fence>(origin, std::move(pending))), worker_(std::move(worker)),
          run_(std::move(run)), operation_(std::move(operation)),
          call_label_(std::move(call_label)) {}

    ~SelectedGraphPublication() { Retire(); }

    // Invoke on the original runtime from the canonical Graph publisher only.
    // Never expose this receiver as a HostObject with raw bytes/approval setters.
    // Returning true is queue admission, NOT a verified replay. The caller must
    // await PublicLiteratureFinished before allowing the Graph to append ToolMessage.
    bool StageCanonicalResult(jsi::Runtime &runtime, const jsi::Object &offer) noexcept {
        if (attempted_ || !worker_ || !SameRuntime(runtime) || !fence_->Live())
            return false;
        attempted_ = true;
        bool staged = false;
        try {
            staged = Stage(runtime, offer);
        } catch (...) {
        }
        if (!staged)
            Retire();
        return staged;
    }

    // Only the original worker's kVerifiedStop callback can call this on
    // its RuntimeExecutor. Mere queueing never acknowledges the Graph.
    bool ConfirmVerifiedReplay(jsi::Runtime &runtime,
                               orot::litert::PublicLiteratureWorkerOutcome outcome) {
        if (outcome != orot::litert::PublicLiteratureWorkerOutcome::kVerifiedStop ||
            !SameRuntime(runtime) || !fence_->Live() ||
            !fence_->taken.load(std::memory_order_acquire))
            return false;
        return !fence_->replayed.exchange(true, std::memory_order_acq_rel) && fence_->Live();
    }

    void Retire() noexcept {
        fence_->revoked.store(true, std::memory_order_release);
        if (!fence_->replayed.load(std::memory_order_acquire))
            orot::litert::CancelPublicLiteratureNativeWorker(worker_);
    }

  private:
    bool SameRuntime(jsi::Runtime &runtime) const {
        auto before = registration_.lock();
        return before && before == RuntimeRegistration(runtime);
    }

    static bool Matches(jsi::Runtime &runtime, const jsi::Object &offer, const char *property,
                        const std::string &expected) {
        if (expected.empty() || expected.size() > 1024)
            return false;
        auto value = offer.getProperty(runtime, property);
        return value.isString() && value.getString(runtime).utf8(runtime) == expected;
    }

    static bool GraphCurrent(jsi::Runtime &runtime, const jsi::Object &offer,
                             const jsi::Object &signal) {
        const auto aborted = signal.getProperty(runtime, "aborted");
        if (!aborted.isBool() || aborted.getBool())
            return false;
        auto current =
            offer.getPropertyAsFunction(runtime, "isCurrent").callWithThis(runtime, offer);
        return current.isBool() && current.getBool();
    }

    bool Stage(jsi::Runtime &runtime, const jsi::Object &offer) {
        if (!Matches(runtime, offer, "operationRunId", run_) ||
            !Matches(runtime, offer, "operationKey", operation_) ||
            !Matches(runtime, offer, "nativeCallId", call_label_))
            return false;
        auto signal = offer.getPropertyAsObject(runtime, "signal");
        if (!GraphCurrent(runtime, offer, signal))
            return false;
        // AbortSignal dispatch is synchronous. JS installs this before reading
        // the one-use result; revocation touches only a C++ atomic off-thread.
        auto invalidate = jsi::Function::createFromHostFunction(
            runtime, jsi::PropNameID::forAscii(runtime, "retireTypedResult"), 0,
            [weak = std::weak_ptr<Fence>(fence_), worker = std::weak_ptr(worker_)](
                jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
                if (auto fence = weak.lock()) {
                    fence->revoked.store(true, std::memory_order_release);
                    if (!fence->replayed.load(std::memory_order_acquire))
                        orot::litert::CancelPublicLiteratureNativeWorker(worker.lock());
                }
                return jsi::Value::undefined();
            });
        signal.getPropertyAsFunction(runtime, "addEventListener")
            .callWithThis(runtime, signal, jsi::String::createFromAscii(runtime, "abort"),
                          std::move(invalidate));
        if (!SameRuntime(runtime) || !fence_->Live() || !GraphCurrent(runtime, offer, signal))
            return false;
        auto value = offer.getPropertyAsFunction(runtime, "take").callWithThis(runtime, offer);
        if (!value.isString())
            return false;
        auto bytes = value.getString(runtime).utf8(runtime);
        if (bytes.empty() || bytes.size() > 65'536 || bytes.front() != '{' ||
            !SameRuntime(runtime) || !fence_->Live() || !GraphCurrent(runtime, offer, signal))
            return false;
        fence_->bytes = std::move(bytes);
        return orot::litert::CompletePublicLiteratureNativeWorker(
            worker_, fence_->offered.generation, fence_->offered.call,
            Completion{fence_, Fence::Current, Fence::Take});
    }

    std::weak_ptr<Registration> registration_;
    std::shared_ptr<Fence> fence_;
    Worker worker_;
    const std::string run_;
    const std::string operation_;
    const std::string call_label_;
    bool attempted_ = false; // RuntimeExecutor only.
};
