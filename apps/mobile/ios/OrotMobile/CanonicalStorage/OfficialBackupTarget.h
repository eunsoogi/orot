#pragma once
#import <Foundation/Foundation.h>
#include "OfficialCanonicalAdmission.h"
#include "CanonicalJsiExecutor.hpp"

namespace orot::storage {
using BackupCopy = std::function<CanonicalJsiExecutor::Work(jsi::Runtime &, const jsi::Object &)>;

inline std::string stagingBackupPath() {
    NSURL *support = [[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory
                                                            inDomains:NSUserDomainMask]
                         .firstObject;
    if (!support)
        throw SqliteError(SQLITE_MISUSE);
    NSURL *target =
        [[support URLByAppendingPathComponent:@"ICloudBackup/Staging/database-snapshot.db"]
            URLByResolvingSymlinksInPath];
    return target.path.fileSystemRepresentation;
}

inline BackupCopy backupCopyTo(const std::shared_ptr<CanonicalConnectionOwner> &owner,
                               const std::string &nativeTarget) {
    return [owner, nativeTarget](jsi::Runtime &rt,
                                 const jsi::Object &options) -> CanonicalJsiExecutor::Work {
        const auto directory = options.getProperty(rt, "directory");
        const auto name = options.getProperty(rt, "name");
        const auto key = options.getProperty(rt, "key");
        if (!directory.isString() || !name.isString() || !key.isString())
            throw SqliteError(SQLITE_MISUSE);
        const auto component = name.getString(rt).utf8(rt);
        if (component.empty() || component.find('/') != std::string::npos || component == "." ||
            component == "..")
            throw SqliteError(SQLITE_MISUSE);
        NSURL *folder = [NSURL fileURLWithPath:@(directory.getString(rt).utf8(rt).c_str())
                                   isDirectory:YES];
        NSURL *target = [[folder URLByAppendingPathComponent:@(component.c_str())]
            URLByResolvingSymlinksInPath];
        const std::string path = target.path.fileSystemRepresentation;
        if (path != nativeTarget)
            throw SqliteError(SQLITE_MISUSE);
        auto credential = std::make_shared<StartupCredential>(key.getString(rt).utf8(rt));
        if (credential->bytes.size() != 64 ||
            !std::all_of(credential->bytes.begin(), credential->bytes.end(), [](unsigned char ch) {
                return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') ||
                       (ch >= 'A' && ch <= 'F');
            }))
            throw SqliteError(SQLITE_MISUSE);
        auto ticket =
            std::make_shared<CanonicalConnectionOwner::UnscopedTicket>(owner->reserveUnscoped());
        if (!*ticket)
            throw SqliteError(SQLITE_MISUSE);
        return [owner, ticket, credential, path] {
            owner->copyOnWorker(std::move(*ticket), path, credential->bytes);
            credential->clear();
            return [](jsi::Runtime &) { return jsi::Value::undefined(); };
        };
    };
}
} // namespace orot::storage
