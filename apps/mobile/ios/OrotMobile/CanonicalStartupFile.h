#pragma once
#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#include <cerrno>
#include <fcntl.h>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

namespace orot::startup {
inline bool absent(const std::string &path) {
    struct stat info{};
    return lstat(path.c_str(), &info) == -1 && errno == ENOENT;
}

// An interrupted first install may leave an empty main file with its pending
// key. Atomically reserve only the fixed path, then keep the driver's normal
// fail-on-create rule so this factory cannot replace a vanished ready file.
inline void reserveFreshFile(const std::string &folder) {
    if (folder.empty())
        throw std::runtime_error("Canonical folder unavailable");
    const auto path = folder + "/orot-secure.db";
    if (!absent(path + "-wal") || !absent(path + "-shm") || !absent(path + "-journal"))
        throw std::runtime_error("Canonical sidecars already exist");
    const int fd =
        open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, S_IRUSR | S_IWUSR);
    if (fd < 0)
        throw std::runtime_error("Canonical first-run file could not be reserved");
#if TARGET_OS_IOS
    NSString *file = @(path.c_str());
    // Never offer a new database until its file has the normal Complete class.
    if (![[NSFileManager defaultManager]
            setAttributes:@{NSFileProtectionKey : NSFileProtectionComplete}
             ofItemAtPath:file
                    error:nullptr]) {
        unlink(path.c_str());
        close(fd);
        throw std::runtime_error("Canonical first-run file protection unavailable");
    }
#endif
    close(fd);
}
} // namespace orot::startup
