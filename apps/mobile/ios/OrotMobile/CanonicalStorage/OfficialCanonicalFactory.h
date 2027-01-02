#pragma once
#import <Foundation/Foundation.h>
#include "CanonicalLocalOwnership.hpp"

void OrotInstallOfficialCanonicalDatabaseFactory(
    facebook::jsi::Runtime &runtime,
    const std::shared_ptr<orot::storage::CanonicalRuntimeHolder> &holder);

namespace orot::storage { void setOfficialCanonicalStartupProtected(BOOL available); }
