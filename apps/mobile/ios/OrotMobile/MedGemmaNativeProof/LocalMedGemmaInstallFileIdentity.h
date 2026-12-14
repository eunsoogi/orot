#pragma once

#include "LocalMedGemmaInstallStore.h"
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace orot::model_install::install_file_identity {

// Both publication and runtime admission use the same physical file identity.
class Descriptor {
  public:
    explicit Descriptor(int fd) : fd(fd) {}
    ~Descriptor() {
        if (fd >= 0)
            close(fd);
    }
    Descriptor(const Descriptor &) = delete;
    int fd;
};
inline bool file(int fd, struct stat &s) {
    return fd >= 0 && fstat(fd, &s) == 0 && S_ISREG(s.st_mode) && s.st_nlink == 1;
}
inline bool same(const struct stat &a, const struct stat &b, bool afterOwnRelink = false) {
#if defined(__APPLE__)
    const auto ac = a.st_ctimespec, bc = b.st_ctimespec, am = a.st_mtimespec, bm = b.st_mtimespec;
#else
    const auto ac = a.st_ctim, bc = b.st_ctim, am = a.st_mtim, bm = b.st_mtim;
#endif
    return a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_mode == b.st_mode &&
           a.st_nlink == b.st_nlink && a.st_size == b.st_size &&
           (afterOwnRelink || (ac.tv_sec == bc.tv_sec && ac.tv_nsec == bc.tv_nsec)) &&
           am.tv_sec == bm.tv_sec && am.tv_nsec == bm.tv_nsec;
}
inline bool named(int root, const std::string &name, const struct stat &s) {
    struct stat visible{};
    return fstatat(root, name.c_str(), &visible, AT_SYMLINK_NOFOLLOW) == 0 && same(s, visible);
}
template <typename ReadDigest>
inline bool sameAssetWith(int fd, const ExactAsset &asset, Port port, struct stat &before,
                          ReadDigest readDigest) {
    if (!file(fd, before) || before.st_size <= 0 ||
        static_cast<std::uint64_t>(before.st_size) != asset.byteCount ||
        !port.policy(fd, false, port.context) || lseek(fd, 0, SEEK_SET) != 0)
        return false;
    Digest actual{};
    struct stat after{};
    return readDigest(fd, actual.data()) && actual == asset.sha256 && file(fd, after) &&
           same(before, after);
}

inline bool sameAsset(int fd, const ExactAsset &asset, Port port, struct stat &before) {
    return sameAssetWith(fd, asset, port, before, [port](int file, unsigned char *digest) {
        return port.hash(file, digest, port.context);
    });
}

} // namespace orot::model_install::install_file_identity
