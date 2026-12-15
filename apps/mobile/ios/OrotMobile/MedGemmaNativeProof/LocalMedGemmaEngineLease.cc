#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER ||          \
    (defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION)
#include "LocalMedGemmaEngineLease.h"
#include <new>
#include <atomic>
#include <unistd.h>
#include <dlfcn.h>

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#include <pthread.h>
#include "LocalMedGemmaProtectedRuntimePort.h"
#include "LocalMedGemmaTypedNativeContinuation.h"
#endif

namespace orot::litert {
namespace {
std::atomic_flag runtime_claim = ATOMIC_FLAG_INIT;
}
std::unique_ptr<LocalEngineLease>
LocalEngineLease::OpenEngineAndSession(std::unique_ptr<model_install::HeldRuntimeAsset> installed,
                                       int max_output_tokens, model_install::RuntimeHashOwner entry,
                                       Session &session) noexcept {
    if (!installed || !entry.current() || max_output_tokens <= 0 || max_output_tokens > 4096)
        return {};
    if (runtime_claim.test_and_set(std::memory_order_acquire))
        return {};
    auto result = std::unique_ptr<LocalEngineLease>(new (std::nothrow)
                                                        LocalEngineLease(std::move(installed)));
    if (!result) {
        runtime_claim.clear(std::memory_order_release);
        return {};
    }
    LiteRtLmEngineSettings *raw_settings = nullptr;
    const int fd = result->installed_->takeFD(entry);
    if (fd < 0)
        return {};
    // takeFD() may have blocked on the same file's digest. Admit the first
    // vendor operation only after reproof, against the owning turn's sticky
    // cancellation state. No owner mutex is carried into the vendor.
    if (!entry.current()) {
        close(fd); // Vendor has not taken ownership.
        return {};
    }
    // The pinned C API owns fd on entry with nonnegative fd and non-null output,
    // even if parse or settings creation fails. Never close fd again here.
    const auto settings_status = litert_lm_engine_settings_create_from_raw_file_descriptor(
        fd, "cpu", nullptr, nullptr, &raw_settings);
    auto settings =
        std::unique_ptr<LiteRtLmEngineSettings, decltype(&litert_lm_engine_settings_delete)>(
            raw_settings, litert_lm_engine_settings_delete);
    if (settings_status != kLiteRtLmStatusOk || !settings || !entry.current() ||
        litert_lm_engine_settings_set_single_threaded_execution(settings.get(), false) !=
            kLiteRtLmStatusOk ||
        !entry.current() ||
        litert_lm_engine_create(settings.get(), &result->engine_) != kLiteRtLmStatusOk ||
        !result->engine_ || !entry.current())
        return {};
    LiteRtLmSessionConfig *raw_session = nullptr;
    const auto session_status = litert_lm_session_config_create(&raw_session);
    Session configured(raw_session, litert_lm_session_config_delete);
    if (session_status != kLiteRtLmStatusOk || !configured ||
        litert_lm_session_config_set_max_output_tokens(configured.get(), max_output_tokens) !=
            kLiteRtLmStatusOk)
        return {};
    session = std::move(configured);
    return result;
}

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
// The audited first-generation text runtime did not require either optional
// setter. Do not change its closed ABI or silently drop context on older images.
extern "C" LiteRtLmStatusCode
litert_lm_conversation_config_set_system_message(LiteRtLmConversationConfig *, const char *)
    __attribute__((weak_import));
extern "C" LiteRtLmStatusCode litert_lm_conversation_config_set_tools(LiteRtLmConversationConfig *,
                                                                      const char *)
    __attribute__((weak_import));
extern "C" LiteRtLmStatusCode
litert_lm_conversation_config_set_messages(LiteRtLmConversationConfig *, const char *)
    __attribute__((weak_import));

namespace {
using ContextSetter = LiteRtLmStatusCode (*)(LiteRtLmConversationConfig *, const char *);

// Optional setters must resolve to the same admitted image as the strict constructor.
bool OwnsContextSetter(ContextSetter setter) noexcept {
    Dl_info base{}, optional{};
    return setter &&
           dladdr(reinterpret_cast<const void *>(litert_lm_orot_conversation_create_strict),
                  &base) &&
           dladdr(reinterpret_cast<const void *>(setter), &optional) && base.dli_fbase &&
           base.dli_fbase == optional.dli_fbase;
}

bool AttachContext(LiteRtLmConversationConfig *config, const char *json,
                   ContextSetter setter) noexcept {
    return !json || (OwnsContextSetter(setter) && setter(config, json) == kLiteRtLmStatusOk);
}
} // namespace

bool LocalEngineLease::OwnsOrdinaryToolContinuationSetters() noexcept {
    // The first graph tool call is not a complete capability. Its protected
    // result needs the exact assistant-call transcript and trusted system
    // preface on the same admitted image before the model can continue.
    return OwnsContextSetter(litert_lm_conversation_config_set_tools) &&
           OwnsContextSetter(litert_lm_conversation_config_set_messages) &&
           OwnsContextSetter(litert_lm_conversation_config_set_system_message);
}

std::unique_ptr<LocalEngineLease>
LocalEngineLease::Open(std::unique_ptr<model_install::HeldRuntimeAsset> installed,
                       int max_output_tokens, model_install::RuntimeHashOwner entry,
                       const char *system, const char *history, const char *tools) noexcept {
    std::unique_ptr<LocalEngineLease> result;
    Session session(nullptr, litert_lm_session_config_delete);
    result = OpenEngineAndSession(std::move(installed), max_output_tokens, entry, session);
    if (!result)
        return {};
    LiteRtLmConversationConfig *raw_config = nullptr;
    const auto config_status = litert_lm_conversation_config_create(&raw_config);
    auto config = std::unique_ptr<LiteRtLmConversationConfig,
                                  decltype(&litert_lm_conversation_config_delete)>(
        raw_config, litert_lm_conversation_config_delete);
    if (config_status != kLiteRtLmStatusOk || !config ||
        litert_lm_conversation_config_set_session_config(config.get(), session.get()) !=
            kLiteRtLmStatusOk ||
        !AttachContext(config.get(), system, litert_lm_conversation_config_set_system_message) ||
        !AttachContext(config.get(), history, litert_lm_conversation_config_set_messages) ||
        !AttachContext(config.get(), tools, litert_lm_conversation_config_set_tools) ||
        !entry.current() ||
        litert_lm_orot_conversation_create_strict(result->engine_, config.get(),
                                                  &result->conversation_) != kLiteRtLmStatusOk ||
        !result->conversation_)
        return {};
    return result;
}
#endif
LocalEngineLease::~LocalEngineLease() {
    if (conversation_)
        litert_lm_conversation_delete(conversation_);
    if (engine_)
        litert_lm_engine_delete(engine_);
    installed_.reset();
    runtime_claim.clear(std::memory_order_release);
}
#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
LRLease LocalEngineLease::TransferableLaneLease() noexcept {
    return LRLease{conversation_, this, [](void *held) {
                       // The C ring disposes the positively drained conversation first. The
                       // retained owner then closes its engine and releases installer guard.
                       auto *lease = static_cast<LocalEngineLease *>(held);
                       lease->conversation_ = nullptr;
                       delete lease;
                   }};
}
#endif

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
namespace {
struct RetainedInstalledTurn {
    explicit RetainedInstalledTurn(TypedFinalReplayOwner owner) : selected(std::move(owner)) {}
    const TypedFinalReplayOwner selected;
    mutable std::mutex publication_lock;
    std::weak_ptr<PublicLiteratureReplayLedger> publication;
    std::unique_ptr<LocalEngineLease> engine;
    std::unique_ptr<LiteRtLmSessionConfig, decltype(&litert_lm_session_config_delete)> config{
        nullptr, litert_lm_session_config_delete};

    static bool Current(const void *raw, uint64_t generation) noexcept {
        const auto &turn = *static_cast<const RetainedInstalledTurn *>(raw);
        std::shared_ptr<PublicLiteratureReplayLedger> ledger;
        {
            std::lock_guard lock(turn.publication_lock);
            ledger = turn.publication.lock();
        }
        return turn.selected.generation == generation && turn.selected.Current() &&
               (!ledger || ledger->PublicationCurrent());
    }

    static bool ContinueHash(void *raw) {
        return static_cast<const RetainedInstalledTurn *>(raw)->selected.Current();
    }
};
} // namespace

std::pair<TypedNativeContinuation::BeginStatus, std::shared_ptr<TypedNativeContinuation>>
TypedNativeContinuation::RegisterAndBeginInstalled(
    TypedFinalReplayOwner selected, int max_output_tokens, const char *compiled_caption,
    const char *approved_schema, const char *owned_prompt, LiteRtLmStreamCallback callback,
    std::shared_ptr<void> cookie) noexcept {
    constexpr auto rejected = BeginStatus::kRejected;
    if (pthread_main_np() != 0 || !selected.Current() || !compiled_caption || !approved_schema ||
        !owned_prompt || !callback || !cookie || max_output_tokens <= 0 || max_output_tokens > 4096)
        return {rejected, {}};
    try {
        auto turn = std::make_shared<RetainedInstalledTurn>(std::move(selected));
        const auto generation = turn->selected.generation;
        // Check the package and the held native owner before accessing the install store.
        auto continuation = Register({turn, generation, RetainedInstalledTurn::Current});
        if (!continuation || !turn->selected.Current())
            return {rejected, {}};
        const model_install::RuntimeHashOwner owner{turn.get(),
                                                    RetainedInstalledTurn::ContinueHash};
        auto installed = model_install::HoldOfficialMedGemmaForNativeTurn(owner);
        if (!installed || !owner.current())
            return {rejected, {}};
        turn->engine = LocalEngineLease::OpenEngineAndSession(
            std::move(installed), max_output_tokens, owner, turn->config);
        if (!turn->engine || !owner.current())
            return {rejected, {}};
        auto ledger =
            PublicLiteratureReplayLedger::Create(turn->selected, turn->engine->engine_, turn);
        if (!ledger || !owner.current())
            return {rejected, {}};
        {
            std::lock_guard lock(turn->publication_lock);
            turn->publication = ledger;
        }
        continuation->public_ledger_ = ledger;
        // The held engine and one app-owned ledger stay with the native receiver.
        const auto status = continuation->Begin(turn->engine->engine_, turn->config.get(),
                                                ledger->Port(), compiled_caption, approved_schema,
                                                owned_prompt, callback, std::move(cookie));
        return status == rejected
                   ? std::make_pair(rejected, std::shared_ptr<TypedNativeContinuation>{})
                   : std::make_pair(status, std::move(continuation));
    } catch (...) {
        return {rejected, {}};
    }
}
#endif
} // namespace orot::litert
#endif
