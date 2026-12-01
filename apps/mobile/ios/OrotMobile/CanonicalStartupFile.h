#pragma once
#include "CanonicalStartupDiagnostic.h"
#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#include <cerrno>
#include <fcntl.h>
#include <optional>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

#ifdef OROT_STARTUP_TEST_FILE_PROTECTION
bool OrotTestEnsureComplete(const std::string &path);
#endif

namespace orot::startup {
struct FileIdentity {
    dev_t device;
    ino_t inode;
    bool operator==(const FileIdentity &) const = default;
};

inline std::optional<FileIdentity> regularFile(const std::string &path) {
    struct stat info{};
    if (lstat(path.c_str(), &info) != 0 && errno == ENOENT)
        return std::nullopt;
    if (!S_ISREG(info.st_mode))
        throw std::runtime_error("Canonical database file is unavailable");
    return FileIdentity{info.st_dev, info.st_ino};
}

inline std::optional<FileIdentity> requireComplete(const std::string &path) {
    const auto original = regularFile(path);
    if (!original)
        return std::nullopt;
#if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
    if (!OrotTestEnsureComplete(path))
        throw std::runtime_error("Canonical database file protection unavailable");
#elif TARGET_OS_IOS
    NSFileManager *manager = [NSFileManager defaultManager];
    NSString *file = @(path.c_str());
    auto isComplete = [&](bool repairMissingMetadata) {
        NSDictionary *attributes = [manager attributesOfItemAtPath:file error:nullptr];
        if (!attributes)
            return false;
        id raw = attributes[NSFileProtectionKey];
        if (raw && ![raw isEqual:NSFileProtectionComplete])
            return false;
        // Foundation may omit the FileManager attribute on Simulator. Its
        // URL metadata must then independently report the exact protection.
        auto readProtection = [&]() -> id {
            id observed = nil;
            return [[NSURL fileURLWithPath:file] getResourceValue:&observed
                                                           forKey:NSURLFileProtectionKey
                                                            error:nullptr]
                       ? observed
                       : nil;
        };
        id observed = readProtection();
        if ([observed isEqual:NSURLFileProtectionComplete] || (raw && !observed))
            return true;
        if (raw || !repairMissingMetadata)
            return false;
        if (![[NSURL fileURLWithPath:file] setResourceValue:NSURLFileProtectionComplete
                                                     forKey:NSURLFileProtectionKey
                                                      error:nullptr]) {
            traceStartup(StartupEvent::protectionSetFailed);
            throw std::runtime_error("Canonical database file protection unavailable");
        }
        return [readProtection() isEqual:NSURLFileProtectionComplete];
    };
    if (!isComplete(false)) {
        if (![manager setAttributes:@{NSFileProtectionKey : NSFileProtectionComplete}
                       ofItemAtPath:file
                              error:nullptr]) {
            traceStartup(StartupEvent::protectionSetFailed);
            throw std::runtime_error("Canonical database file protection unavailable");
        }
        traceStartup(StartupEvent::protectionSet);
        if (!isComplete(true)) {
            traceStartup(StartupEvent::protectionReadbackFailed);
            throw std::runtime_error("Canonical database file protection unavailable");
        }
    }
#endif
    if (regularFile(path) != original)
        throw std::runtime_error("Canonical database file changed during protection");
    traceStartup(StartupEvent::protectionReadback);
    return original;
}

// An interrupted first install may leave an empty main file with its pending
// key. Keep the driver's fail-on-create rule and never unlink a pending file
// here: a successor may need the original database or its recovery journal.
inline std::string databasePath(const std::string &folder) {
    if (folder.empty())
        throw std::runtime_error("Canonical folder unavailable");
    return folder + "/orot-secure.db";
}

inline void reserveFreshFile(const std::string &path) {
    if (regularFile(path + "-wal") || regularFile(path + "-shm") || regularFile(path + "-journal"))
        throw std::runtime_error("Canonical sidecars already exist");
    const int fd =
        open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, S_IRUSR | S_IWUSR);
    if (fd < 0)
        throw std::runtime_error("Canonical first-run file could not be reserved");
    close(fd);
}

inline FileIdentity protectPendingFiles(const std::string &path) {
    const auto main = requireComplete(path);
    if (!main)
        throw std::runtime_error("Canonical pending database file is unavailable");
    requireComplete(path + "-wal");
    requireComplete(path + "-shm");
    requireComplete(path + "-journal");
    return *main;
}
} // namespace orot::startup
