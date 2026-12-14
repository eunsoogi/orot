#pragma once
#include "LocalMedGemmaInstallFileIdentity.h"
#include <cerrno>
#include <sys/xattr.h>

namespace orot::model_install {
namespace bootstrap_detail {
constexpr auto storeName = "OrotMedGemmaInstalled";
constexpr auto guardName = "commit.lock";
#ifdef __APPLE__
constexpr auto receiptName = "app.orot.medgemma.store.bootstrap.v1";
#else
constexpr auto receiptName = "user.app.orot.medgemma.store.bootstrap.v1";
#endif

inline bool sameIdentity(const struct stat &left, const struct stat &right) {
    return left.st_dev == right.st_dev && left.st_ino == right.st_ino &&
           (left.st_mode & S_IFMT) == (right.st_mode & S_IFMT);
}
inline bool sameName(int dir, const char *leaf, const struct stat &identity) {
    struct stat current{};
    return fstatat(dir, leaf, &current, AT_SYMLINK_NOFOLLOW) == 0 &&
           sameIdentity(identity, current);
}
inline std::string bootstrapReceipt(const struct stat &folder, const struct stat &guard) {
    return "orot-store-bootstrap-v1:" + std::to_string(static_cast<int64_t>(folder.st_dev)) + ":" +
           std::to_string(static_cast<uint64_t>(folder.st_ino)) + ":" +
           std::to_string(static_cast<int64_t>(guard.st_dev)) + ":" +
           std::to_string(static_cast<uint64_t>(guard.st_ino));
}
inline bool stamp(int fd, const std::string &expected) {
#ifdef __APPLE__
    return fsetxattr(fd, receiptName, expected.data(), expected.size(), 0, XATTR_CREATE) == 0;
#else
    return fsetxattr(fd, receiptName, expected.data(), expected.size(), XATTR_CREATE) == 0;
#endif
}
inline bool stampMatches(int fd, const std::string &expected) {
    char stored[256]{};
#ifdef __APPLE__
    const auto n = fgetxattr(fd, receiptName, stored, sizeof(stored), 0, 0);
#else
    const auto n = fgetxattr(fd, receiptName, stored, sizeof(stored));
#endif
    return n == static_cast<ssize_t>(expected.size()) &&
           expected.compare(0, expected.size(), stored, expected.size()) == 0;
}
} // namespace bootstrap_detail

/// Opens the one app-owned store. mkdirat is the initialization election:
/// only the creator of a new directory can create its guard. An existing
/// directory with no genuine bootstrap identity can never be repaired here.
struct ProtectedStoreBootstrap final {
    install_file_identity::Descriptor directory{-1};
    install_file_identity::Descriptor guard{-1};

    bool open(int support, bool allowFresh, FilePolicy protection, void *state) {
        using namespace bootstrap_detail;
        if (support < 0 || !protection || directory.fd >= 0 || guard.fd >= 0)
            return false;
        bool fresh = false;
        if (allowFresh) {
            fresh = mkdirat(support, storeName, 0700) == 0;
            if (!fresh && errno != EEXIST)
                return false;
        }
        directory.fd = openat(support, storeName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        struct stat folder{}, lock{};
        if (directory.fd < 0 || fstat(directory.fd, &folder) != 0 || !S_ISDIR(folder.st_mode) ||
            folder.st_uid != geteuid() || (folder.st_mode & 0777) != 0700 ||
            !sameName(support, storeName, folder))
            return false;

        const auto cleanFresh = [&] {
            // Leave prior files, an unexpected guard, and nonempty folders
            // alone. Only the O_EXCL guard from this attempt is unlinkable.
            if (!fresh || !sameName(support, storeName, folder))
                return;
            if (guard.fd >= 0 && fstat(guard.fd, &lock) == 0 &&
                sameName(directory.fd, guardName, lock))
                (void)unlinkat(directory.fd, guardName, 0);
            (void)unlinkat(support, storeName, AT_REMOVEDIR);
        };
        if (!protection(directory.fd, fresh, state)) {
            cleanFresh();
            return false;
        }
        if (fresh) {
            guard.fd = openat(directory.fd, guardName,
                              O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
        } else {
            guard.fd =
                openat(directory.fd, guardName, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
        }
        if (guard.fd < 0 || fstat(guard.fd, &lock) != 0 || !S_ISREG(lock.st_mode) ||
            lock.st_uid != geteuid() || lock.st_size != 0 || lock.st_nlink != 1 ||
            (lock.st_mode & 0777) != 0600 || !sameName(directory.fd, guardName, lock) ||
            !protection(guard.fd, fresh, state)) {
            cleanFresh();
            return false;
        }

        const auto identity = bootstrapReceipt(folder, lock);
        if ((fresh && (fsync(guard.fd) != 0 || !stamp(directory.fd, identity) ||
                       fsync(directory.fd) != 0 || fsync(support) != 0)) ||
            !stampMatches(directory.fd, identity) || !sameName(support, storeName, folder) ||
            !sameName(directory.fd, guardName, lock)) {
            cleanFresh();
            return false;
        }
        return true;
    }
};
} // namespace orot::model_install
