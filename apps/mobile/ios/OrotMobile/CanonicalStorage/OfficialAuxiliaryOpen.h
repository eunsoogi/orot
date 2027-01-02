#pragma once
#import <Foundation/Foundation.h>
#import <TargetConditionals.h>
#include "CanonicalJsiFacade.hpp"
#include "SqliteOpen.hpp"
#include "OfficialCanonicalAdmission.h"
#include "OfficialBackupTarget.h"
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
#include <regex>
#endif

namespace orot::storage {

// Existing trusted app paths: keyed read-only owners, public bundled nutrition
// reference, and the native-issued restore work directory. Primary creation and
// writable canonical ownership stay with the single native startup reservation.
inline jsi::Object openAuxiliary(jsi::Runtime &rt,
                                 const std::shared_ptr<CanonicalRuntimeHolder> &holder,
                                 const jsi::Object &options) {
    const auto value = [&](const char *name) { return options.getProperty(rt, name); };
    const auto nameValue = value("name"), locationValue = value("location"),
               keyValue = value("encryptionKey");
    const auto readOnlyValue = value("readOnly"), failOnCreateValue = value("failOnCreate");
    if (!nameValue.isString())
        throw SqliteError(SQLITE_MISUSE);
    const auto name = nameValue.getString(rt).utf8(rt);
    if (!name.size() || name == "." || name == ".." || name.find('/') != std::string::npos)
        throw SqliteError(SQLITE_MISUSE);
    NSString *directory = @(holder->folder().c_str());
    if (!locationValue.isUndefined()) {
        if (!locationValue.isString())
            throw SqliteError(SQLITE_MISUSE);
        directory = @(locationValue.getString(rt).utf8(rt).c_str());
    }
    NSURL *folder = [[NSURL fileURLWithPath:directory
                                isDirectory:YES] URLByResolvingSymlinksInPath];
    if (!folder.isFileURL)
        throw SqliteError(SQLITE_MISUSE);
    const bool readOnly = readOnlyValue.isBool() && readOnlyValue.getBool();
    const bool failOnCreate = failOnCreateValue.isBool() && failOnCreateValue.getBool();
    NSURL *file = [folder URLByAppendingPathComponent:@(name.c_str())];
    const auto path = std::string(file.path.fileSystemRepresentation);
    const auto home = [[NSURL fileURLWithPath:NSHomeDirectory()
                                  isDirectory:YES] URLByResolvingSymlinksInPath]
                          .path;
    const bool insideHome = [folder.path hasPrefix:[home stringByAppendingString:@"/"]];
    bool allowed = false;
    if (!keyValue.isUndefined()) {
        if (!keyValue.isString())
            throw SqliteError(SQLITE_MISUSE);
        if (insideHome && readOnly)
            allowed = true;
        NSURL *support =
            [[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory
                                                   inDomains:NSUserDomainMask]
                .firstObject;
        NSURL *restore = [[support URLByAppendingPathComponent:@"ICloudBackup/Restore"
                                                   isDirectory:YES] URLByResolvingSymlinksInPath];
        // This is the existing native-issued UUID staging directory, not a
        // general writable connection to the original canonical file.
        if (insideHome && !readOnly && name == "database-restored.db" &&
            [folder.URLByDeletingLastPathComponent.path isEqualToString:restore.path] &&
            [[NSUUID alloc] initWithUUIDString:folder.lastPathComponent])
            allowed = true;
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
        // Existing app E2E synthetic fixture writers are simulator-only.
        if (insideHome)
            allowed = true;
#endif
    } else if (name == "nutrition-reference.sqlite" && readOnly && failOnCreate) {
        const auto bundle = [[NSBundle mainBundle].bundleURL URLByResolvingSymlinksInPath].path;
        allowed = [folder.path isEqualToString:bundle] ||
                  [folder.path hasPrefix:[bundle stringByAppendingString:@"/"]];
    }
    if (!allowed || !holder->currentRuntime(rt) || !holder->beginAuxiliaryOpen())
        throw SqliteError(SQLITE_MISUSE);
    struct EndOpen {
        std::shared_ptr<CanonicalRuntimeHolder> holder;
        ~EndOpen() { holder->endAuxiliaryOpen(); }
    } end{holder};
    OpenResult opened;
    if (keyValue.isUndefined())
        opened = openBundledNutrition(path);
    else {
        StartupCredential key(keyValue.getString(rt).utf8(rt));
        opened = openEncrypted(path,
                               readOnly       ? OpenMode::ReadOnlyExisting
                               : failOnCreate ? OpenMode::Existing
                                              : OpenMode::CreateAuthorized,
                               key.bytes);
    }
    if (!opened.handle)
        throw SqliteError(opened.status);
    auto owner = std::make_shared<CanonicalConnectionOwner>(opened.handle);
    auto queue = dispatch_queue_create("com.orot.mobile.auxiliary-sqlite", DISPATCH_QUEUE_SERIAL);
    const auto queueClose = [owner, queue, progress = (*holder).progressWitness()] {
        owner->retire();
        dispatch_async(queue, ^{
          (void)owner->closeOnWorker();
          if (progress)
              progress();
        });
    };
    const bool retained = holder->holdAuxiliaryConnection(owner, queueClose);
    if (!retained || !opened.usable()) {
        owner->retire();
        (void)owner->closeOnWorker();
        throw SqliteError(opened.status);
    }
    try {
        auto configured = owner->reserveUnscoped();
        if (!configured)
            throw SqliteError(SQLITE_MISUSE);
        if (!keyValue.isUndefined())
            owner->executeUnscoped(std::move(configured), "PRAGMA cipher_memory_security=ON");
        auto executor = std::make_shared<CanonicalJsiExecutor>(rt, holder->invoker(),
                                                               holder->currentWitness(), queue);
        BackupCopy copy;
        NSURL *support =
            [[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory
                                                   inDomains:NSUserDomainMask]
                .firstObject;
        NSURL *restore = [[support URLByAppendingPathComponent:@"ICloudBackup/Restore"
                                                   isDirectory:YES] URLByResolvingSymlinksInPath];
        if (readOnly && name == "database-snapshot.db" &&
            [folder.URLByDeletingLastPathComponent.path isEqualToString:restore.path] &&
            [[NSUUID alloc] initWithUUIDString:folder.lastPathComponent]) {
            NSURL *target = [folder URLByAppendingPathComponent:@"database-restored.db"];
            copy = backupCopyTo(owner, target.path.fileSystemRepresentation);
        }
        auto facade =
            std::make_shared<CanonicalJsiFacade>(owner, executor, queueClose, std::move(copy));
        auto object = facade->bind(rt);
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
        // Only the generated UUID test namespace has a deletion operation.
        // The production storage facade never exposes a file deletion method.
        const auto identity = orot::startup::regularFile(path);
        const auto known = std::regex(
            R"(^test-(health-context|pagination|period-cache|ai-scale|settings-consent)-[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\.db$)");
        if (identity && std::regex_match(name, known)) {
            object.setProperty(
                rt, "deleteSynthetic",
                jsi::Function::createFromHostFunction(
                    rt, jsi::PropNameID::forAscii(rt, "deleteSynthetic"), 0,
                    [owner, executor, path, identity](jsi::Runtime &runtime, const jsi::Value &,
                                                      const jsi::Value *,
                                                      size_t count) -> jsi::Value {
                        if (count)
                            throw SqliteError(SQLITE_MISUSE);
                        owner->retire();
                        return executor->submit(runtime, [owner, path, identity] {
                            if (!owner->physicallyClosed())
                                checkSqlite(owner->closeOnWorker());
                            if (orot::startup::regularFile(path) != identity)
                                throw SqliteError(SQLITE_MISUSE);
                            for (const auto *suffix : {"-journal", "-wal", "-shm", ""}) {
                                const auto file = path + suffix;
                                if (orot::startup::regularFile(file) && unlink(file.c_str()) != 0)
                                    throw SqliteError(SQLITE_IOERR);
                            }
                            return [](jsi::Runtime &) { return jsi::Value::undefined(); };
                        });
                    }));
        }
#endif
        return object;
    } catch (...) {
        owner->retire();
        (void)owner->closeOnWorker();
        throw;
    }
}
} // namespace orot::storage
