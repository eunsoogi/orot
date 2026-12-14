#pragma once

#include <cerrno>
#include <cstddef>
#include <unistd.h>

namespace orot::model_install {
namespace {
static bool writeAll(int fd, const void *raw, size_t size, int *failure = nullptr) {
    if (failure)
        *failure = 0;
    auto bytes = static_cast<const unsigned char *>(raw);
    while (size) {
        const auto n = write(fd, bytes, size);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0) {
            // A zero-byte write is not evidence of a filesystem errno.
            if (failure && n < 0)
                *failure = errno;
            return false;
        }
        bytes += n;
        size -= static_cast<size_t>(n);
    }
    return true;
}
} // namespace
} // namespace orot::model_install
