#pragma once

#include "LocalMedGemmaInstallFileIdentity.h"
#include <string>
#include <unistd.h>

namespace orot::model_install::install_store_internal {

inline constexpr auto active = "active";
inline constexpr auto guardName = "commit.lock";
inline void unlinkOwned(int root, const std::string &name, int fd) {
    struct stat owned{};
    if (install_file_identity::file(fd, owned) && install_file_identity::named(root, name, owned))
        unlinkat(root, name.c_str(), 0);
}

} // namespace orot::model_install::install_store_internal
