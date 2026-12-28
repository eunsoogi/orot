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

#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
// A Simulator stores app files on the Mac's own volume. Virtual CI hosts have
// volumes without file protection: writing the attribute reports success but the
// grade stays at the volume default, so Complete can never be read back.
// Only that exact state is accepted, and only in the synthetic test product.
// Devices and ordinary builds do not compile this function. An unknown
// capability, a failed query or any other grade still refuses to open.
inline bool isUnprotectableTestFile(VolumeProtection volume, id observed, NSError *error) {
    return volume == VolumeProtection::unsupported && !error &&
           [observed isEqual:NSURLFileProtectionCompleteUntilFirstUserAuthentication];
}
#endif

inline std::optional<FileIdentity> requireComplete(const std::string &path,
                                                   [[maybe_unused]] const char *target) {
    const auto original = regularFile(path);
    if (!original)
        return std::nullopt;
#if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
    if (!OrotTestEnsureComplete(path))
        throw std::runtime_error("Canonical database file protection unavailable");
#elif TARGET_OS_IOS
    NSFileManager *manager = [NSFileManager defaultManager];
    NSString *file = @(path.c_str());
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
    NSError *queryError = nil;
    id observedGrade = nil;
    const char *branch = "attributes";
#endif
    auto isComplete = [&](bool repairMissingMetadata) {
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
        queryError = nil;
        observedGrade = nil;
        branch = "attributes";
        NSDictionary *attributes = [manager attributesOfItemAtPath:file error:&queryError];
#else
        NSDictionary *attributes = [manager attributesOfItemAtPath:file error:nullptr];
#endif
        if (!attributes)
            return false;
        id raw = attributes[NSFileProtectionKey];
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
        observedGrade = raw;
#endif
        if (raw && ![raw isEqual:NSFileProtectionComplete])
            return false;
        // Foundation may omit the FileManager attribute on Simulator. Its
        // URL metadata must then independently report the exact protection.
        auto readProtection = [&]([[maybe_unused]] const char *queryBranch) -> id {
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
            queryError = nil;
            branch = queryBranch;
            id observed = nil;
            const BOOL read = [[NSURL fileURLWithPath:file] getResourceValue:&observed
                                                                      forKey:NSURLFileProtectionKey
                                                                       error:&queryError];
            observedGrade = read ? observed : nil;
            return observedGrade;
#else
            id observed = nil;
            return [[NSURL fileURLWithPath:file] getResourceValue:&observed
                                                           forKey:NSURLFileProtectionKey
                                                            error:nullptr]
                       ? observed
                       : nil;
#endif
        };
        id observed = readProtection("url");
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
        return [readProtection("url-after-repair") isEqual:NSURLFileProtectionComplete];
    };
    if (!isComplete(false)) {
        if (![manager setAttributes:@{NSFileProtectionKey : NSFileProtectionComplete}
                       ofItemAtPath:file
                              error:nullptr]) {
            traceStartup(StartupEvent::protectionSetFailed);
            throw std::runtime_error("Canonical database file protection unavailable");
        }
        traceStartup(StartupEvent::protectionSet);
        bool accepted = isComplete(true);
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
        if (!accepted) {
            const VolumeProtection volume = volumeProtection(file);
            traceProtectionReadback(target, branch, observedGrade, queryError, volume);
            accepted = isUnprotectableTestFile(volume, observedGrade, queryError);
        }
#endif
        if (!accepted) {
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
    const auto main = requireComplete(path, "db");
    if (!main)
        throw std::runtime_error("Canonical pending database file is unavailable");
    requireComplete(path + "-wal", "wal");
    requireComplete(path + "-shm", "shm");
    requireComplete(path + "-journal", "journal");
    return *main;
}
} // namespace orot::startup
