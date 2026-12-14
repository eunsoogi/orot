#pragma once
#include "LocalMedGemmaInstallStore.h"

namespace orot::model_install {
// C++ only. The native operation owner must keep its exact route and
// protection generation alive until the worker either claims or drops this
// held asset. No path, credential, digest or JS assertion is accepted.
std::unique_ptr<HeldRuntimeAsset> HoldOfficialMedGemmaForNativeTurn(RuntimeHashOwner);
} // namespace orot::model_install
