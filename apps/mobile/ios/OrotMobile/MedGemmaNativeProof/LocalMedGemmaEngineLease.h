#pragma once
#include "LocalMedGemmaInstallStore.h"
#include <memory>
#include <utility>
extern "C" {
#include "LiteRTStreamLane.h"
}
#include "CLiteRTLM/CLiteRTLM.h"

namespace orot::litert {
class LocalEngineLease final {
  public:
    static std::unique_ptr<LocalEngineLease>
    Open(std::unique_ptr<model_install::HeldRuntimeAsset> installed, int max_output_tokens,
         model_install::RuntimeHashOwner entry, const char *system = nullptr,
         const char *history = nullptr, const char *tools = nullptr) noexcept;
    static bool OwnsOrdinaryToolContinuationSetters() noexcept;
    ~LocalEngineLease();
    LocalEngineLease(const LocalEngineLease &) = delete;
    LocalEngineLease &operator=(const LocalEngineLease &) = delete;
    LRLease TransferableLaneLease() noexcept;

  private:
#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
    friend class TypedNativeContinuation;
#endif
    using Session =
        std::unique_ptr<LiteRtLmSessionConfig, decltype(&litert_lm_session_config_delete)>;
    static std::unique_ptr<LocalEngineLease>
    OpenEngineAndSession(std::unique_ptr<model_install::HeldRuntimeAsset> installed,
                         int max_output_tokens, model_install::RuntimeHashOwner entry,
                         Session &session) noexcept;
    explicit LocalEngineLease(std::unique_ptr<model_install::HeldRuntimeAsset> installed) noexcept
        : installed_(std::move(installed)) {}
    std::unique_ptr<model_install::HeldRuntimeAsset> installed_;
    LiteRtLmEngine *engine_ = nullptr;
    LiteRtLmConversation *conversation_ = nullptr;
};
} // namespace orot::litert
