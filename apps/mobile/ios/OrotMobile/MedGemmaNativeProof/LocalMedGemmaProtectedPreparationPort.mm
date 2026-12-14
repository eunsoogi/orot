#import <Foundation/Foundation.h>
#import <TargetConditionals.h>
#include "LocalMedGemmaProtectedPreparationPort.h"
#include "LocalMedGemmaProtectedReceivedImport.h"
#include "LocalMedGemmaProtectedRuntimePort.h"
#include "LocalMedGemmaProtectedStoreBootstrap.h"
#include "LocalMedGemmaPreparationCapacity.h"
#include "LocalMedGemmaInstallFileIdentity.h"
#include <cerrno>
#include <cstring>
#include <sys/statvfs.h>

extern "C" {
bool orot_local_medgemma_sha256(int, unsigned char *, void *);
bool orot_local_medgemma_sha256_cancellable(int, unsigned char *, void *, void *,
                                            OrotModelHashShouldContinue);
}

namespace {
using namespace orot::model_install;
using orot::model_install::install_file_identity::Descriptor;
using namespace preparation_capacity;

NSURL *supportURL(NSError **error = nullptr) {
    return [NSFileManager.defaultManager URLForDirectory:NSApplicationSupportDirectory
                                                inDomain:NSUserDomainMask
                                       appropriateForURL:nil
                                                  create:NO
                                                   error:error];
}

bool sameIdentity(const struct stat &opened, const struct stat &named) {
    return opened.st_dev == named.st_dev && opened.st_ino == named.st_ino &&
           (opened.st_mode & S_IFMT) == (named.st_mode & S_IFMT);
}

struct PolicyContext {
    NSString *root;
    NSString *received;
};

bool fileProtection(int fd, bool prepare, void *state) {
#if TARGET_OS_IOS
    if (!state || fd < 0)
        return false;
    const auto &paths = *static_cast<const PolicyContext *>(state);
    struct stat before{}, named{}, after{};
    char filePath[PATH_MAX]{};
    if (fcntl(fd, F_GETPATH, filePath) != 0 || fstat(fd, &before) != 0 ||
        before.st_uid != geteuid() || (before.st_mode & 0022) != 0 ||
        (!S_ISREG(before.st_mode) && !S_ISDIR(before.st_mode)) || lstat(filePath, &named) != 0 ||
        !sameIdentity(before, named))
        return false;
    NSString *path =
        [NSFileManager.defaultManager stringWithFileSystemRepresentation:filePath
                                                                  length:strlen(filePath)];
    if (!path)
        return false;
    NSString *inside = [paths.root stringByAppendingString:@"/"];
    const bool ownDestination = [path isEqualToString:paths.root] || [path hasPrefix:inside];
    const bool exactReceived = [path isEqualToString:paths.received];
    if ((!ownDestination && !exactReceived) || (prepare && !ownDestination))
        return false;
    NSError *error = nil;
    if (prepare && ![NSFileManager.defaultManager
                       setAttributes:@{NSFileProtectionKey : NSFileProtectionComplete}
                        ofItemAtPath:path
                               error:&error])
        return false;
    if (prepare && S_ISDIR(before.st_mode)) {
        NSURL *folder = [NSURL fileURLWithPath:path isDirectory:YES];
        if (![folder setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:&error])
            return false;
    }
    auto *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:path error:&error];
    // File Protection is public Foundation path metadata, bracketed by the
    // same FD/inode, not an assertion of a private per-FD protection API.
    return [attributes[NSFileProtectionKey] isEqual:NSFileProtectionComplete] &&
           fstat(fd, &after) == 0 && sameIdentity(before, after) && lstat(filePath, &named) == 0 &&
           sameIdentity(after, named);
#else
    (void)fd;
    (void)prepare;
    (void)state;
    return false; // The product port never pretends macOS has iOS protection.
#endif
}

SpaceAdmission filesystemCapacity(int fd, bool includesDownload) {
    struct statvfs info{};
    if (fd < 0 || fstatvfs(fd, &info) != 0)
        return SpaceAdmission::unavailable;
    return classifySpace(additionalFreeSpace(officialBytes, includesDownload), info.f_frsize,
                         info.f_bavail);
}

bool directoryIsMissing(NSError *error) {
    return ([error.domain isEqualToString:NSCocoaErrorDomain] &&
            (error.code == NSFileNoSuchFileError || error.code == NSFileReadNoSuchFileError)) ||
           ([error.domain isEqualToString:NSPOSIXErrorDomain] && error.code == ENOENT);
}

struct ProtectedStorePort {
    PolicyContext context;
    ProtectedStoreBootstrap opened;
    std::unique_ptr<InstallStore> store;

    bool open(bool prepare) {
#if TARGET_OS_IOS
        NSString *supportPath = supportURL().path;
        if (!supportPath.fileSystemRepresentation)
            return false;
        Descriptor base(::open(supportPath.fileSystemRepresentation,
                               O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (base.fd < 0)
            return false;
        char canonical[PATH_MAX]{};
        if (fcntl(base.fd, F_GETPATH, canonical) != 0)
            return false;
        NSString *exactBase =
            [NSFileManager.defaultManager stringWithFileSystemRepresentation:canonical
                                                                      length:strlen(canonical)];
        context.root = [exactBase stringByAppendingPathComponent:@"OrotMedGemmaInstalled"];
        context.received = [exactBase
            stringByAppendingPathComponent:
                @"OrotMedGemmaReceived/077ef7b1dcf9f25bc846966d45fbe7f9264a3ddc.received"];
        if (!context.root || !context.received ||
            !opened.open(base.fd, prepare, fileProtection, &context))
            return false;
        store =
            std::make_unique<InstallStore>(opened.directory.fd, opened.guard.fd,
                                           Port{orot_local_medgemma_sha256, fileProtection,
                                                &context, orot_local_medgemma_sha256_cancellable});
        return static_cast<bool>(store);
#else
        (void)prepare;
        return false;
#endif
    }
};
} // namespace

namespace orot::model_install {
std::unique_ptr<HeldRuntimeAsset> HoldOfficialMedGemmaForNativeTurn(RuntimeHashOwner owner) {
    if (!owner.current())
        return {};
    @autoreleasepool {
        auto port = std::make_shared<ProtectedStorePort>();
        if (!port->open(false) || !owner.current())
            return {};
        // Aliasing ownership keeps the real port policy and paths alive for
        // cancellation-aware verification on the existing worker.
        return ProtectedReceivedImport::HoldOfficial(
            std::shared_ptr<InstallStore>(port, port->store.get()), owner);
    }
}
} // namespace orot::model_install

extern "C" int32_t OrotLocalMedGemmaGetPreparationCapacity(bool includesDownload) {
    @autoreleasepool {
        NSError *lookupError = nil;
        NSString *path = supportURL(&lookupError).path;
        const char *supportPath = path.fileSystemRepresentation;
        Descriptor base(
            supportPath ? open(supportPath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC) : -1);
        const bool missing =
            supportPath ? base.fd < 0 && errno == ENOENT : directoryIsMissing(lookupError);
        // Only a genuinely missing Application Support directory may use the
        // same-volume sandbox estimate. A failed lookup otherwise stays unknown.
        if (base.fd < 0 && missing) {
            NSString *home = NSHomeDirectory();
            if (home.fileSystemRepresentation)
                base.fd = open(home.fileSystemRepresentation,
                               O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        }
        switch (filesystemCapacity(base.fd, includesDownload)) {
        case SpaceAdmission::insufficient:
            return OrotLocalMedGemmaCapacityInsufficient;
        case SpaceAdmission::sufficient:
            return OrotLocalMedGemmaCapacitySufficient;
        default:
            return OrotLocalMedGemmaCapacityUnavailable;
        }
    }
}

extern "C" bool OrotLocalMedGemmaHasPreparedIdentity(void) {
    @autoreleasepool {
        ProtectedStorePort port{};
        return port.open(false) &&
               ProtectedReceivedImport::ReadOfficialPublishedIdentity(*port.store).has_value();
    }
}

extern "C" int32_t OrotLocalMedGemmaPrepareReceived(uint64_t high, uint64_t low) {
    @autoreleasepool {
        auto proof = ReceivedImportProof::Claim(high, low);
        if (!proof || !proof->current())
            return OrotLocalMedGemmaPrepareRetired;
        const int32_t capacity = OrotLocalMedGemmaGetPreparationCapacity(false);
        if (capacity == OrotLocalMedGemmaCapacityInsufficient)
            return OrotLocalMedGemmaPrepareLowSpace;
        if (capacity != OrotLocalMedGemmaCapacitySufficient)
            return OrotLocalMedGemmaPrepareStorageUnavailable;
        ProtectedStorePort port{};
        if (!proof->current())
            return OrotLocalMedGemmaPrepareRetired;
        if (!port.open(true))
            return OrotLocalMedGemmaPrepareStorageUnavailable;
        if (!proof->current())
            return OrotLocalMedGemmaPrepareRetired;
        if (ProtectedReceivedImport::ReadOfficialPublishedIdentity(*port.store))
            return OrotLocalMedGemmaPrepareInstalled;
        NSString *generation =
            [NSUUID.UUID.UUIDString.lowercaseString stringByReplacingOccurrencesOfString:@"-"
                                                                              withString:@""];
        if (!generation.UTF8String)
            return OrotLocalMedGemmaPrepareRejected;
        const auto result = ProtectedReceivedImport::InstallOfficial(*port.store, std::move(proof),
                                                                     generation.UTF8String);
        switch (result.status) {
        case ProtectedReceivedImportStatus::installed:
            return OrotLocalMedGemmaPrepareInstalled;
        case ProtectedReceivedImportStatus::installedSyncUnknown:
            return OrotLocalMedGemmaPrepareNeedsRecheck;
        case ProtectedReceivedImportStatus::storageUnavailable:
            return OrotLocalMedGemmaPrepareStorageUnavailable;
        case ProtectedReceivedImportStatus::insufficientSpace:
            return OrotLocalMedGemmaPrepareLowSpace;
        case ProtectedReceivedImportStatus::retired:
            return OrotLocalMedGemmaPrepareRetired;
        default:
            return OrotLocalMedGemmaPrepareRejected;
        }
    }
}
