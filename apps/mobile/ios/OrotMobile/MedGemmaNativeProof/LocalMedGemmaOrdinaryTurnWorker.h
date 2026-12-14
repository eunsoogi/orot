#pragma once

#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#include "LocalMedGemmaInstallStore.h"
#include <string>
#include <string_view>

namespace orot::litert {
struct OrdinaryTurnResult {
    enum State { complete, cancelled, unavailable };
    State state;
    std::string text;
};

// Called once off the UI thread by the established native owner. The borrowed
// witness and its cancellation predicate must stay live until the worker exits.
// Vault-owned installed model only. No path, store, descriptor, tools, or persistence.
OrdinaryTurnResult RunOrdinaryLocalModelTurn(model_install::RuntimeHashOwner witness,
                                             std::string_view input, bool isMessageEnvelope);
} // namespace orot::litert
#endif
