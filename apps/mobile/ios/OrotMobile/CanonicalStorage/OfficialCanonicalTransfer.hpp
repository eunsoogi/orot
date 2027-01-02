#pragma once

#include "CanonicalJsiFacade.hpp"
#include "SqliteOpen.hpp"
#include "OfficialBackupTarget.h"

namespace orot::storage {

// The existing app startup reservation supplies the original path, key and
// protected-generation witness. It authenticates existing file sets first;
// this function never makes that decision from untrusted JS arguments.
inline PendingCanonicalLocalTransfer
beginOfficialCanonicalTransfer(CanonicalRuntimeHolder &holder,
                               CanonicalRuntimeHolder::Opening &opening, const std::string &path,
                               std::string_view key, const std::function<bool()> &protection,
                               const std::function<void()> &closedWithoutPublication) {
    if (!opening.consume() || !protection || !protection() || path.empty() || key.empty()) {
        closedWithoutPublication();
        throw SqliteError(SQLITE_MISUSE);
    }
    auto opened = openEncrypted(path, OpenMode::Existing, key);
    if (!opened.handle) {
        closedWithoutPublication();
        throw SqliteError(opened.status);
    }
    auto owner = std::make_shared<CanonicalConnectionOwner>(opened.handle);
    auto queue = dispatch_queue_create("com.orot.mobile.canonical-sqlite", DISPATCH_QUEUE_SERIAL);
    const auto queueClose = [owner, queue, progress = (holder).progressWitness()] {
        owner->retire();
        dispatch_async(queue, ^{
          (void)owner->closeOnWorker();
          if (progress)
              progress();
        });
    };
    if (!holder.holdCanonicalConnection(owner, queueClose)) {
        owner->retire();
        if (owner->closeOnWorker() == SQLITE_OK)
            closedWithoutPublication();
        // This owner has not exposed a statement or connection to any caller.
        // If physical closure cannot be established, the existing reservation
        // stays spent rather than authorizing a successor.
        throw SqliteError(SQLITE_MISUSE);
    }
    try {
        if (!opened.usable() || !opening.current() || !protection())
            throw SqliteError(opened.status);
        // Stock SQLCipher's documented memory security ensures allocations on
        // this connection use its secure wiping behavior. No process KDF memo
        // or app-owned cryptographic implementation is added.
        auto configure = owner->reserveUnscoped();
        if (!configure)
            throw SqliteError(SQLITE_MISUSE);
        owner->executeUnscoped(std::move(configure), "PRAGMA cipher_memory_security=ON");
        auto holderExecutor = std::make_shared<CanonicalJsiExecutor>(
            opening.runtime(), opening.invoker(), opening.currentWitness(), queue);
        auto facade = std::make_shared<CanonicalJsiFacade>(
            owner, holderExecutor, queueClose, backupCopyTo(owner, stagingBackupPath()));
        auto raw = facade->bind(opening.runtime());
        auto publication =
            std::make_unique<CanonicalLocalPublication>(opening, owner, protection, queueClose);
        return {std::move(raw), std::move(publication)};
    } catch (...) {
        owner->retire();
        // No external work was scheduled while constructing this facade.
        if (owner->closeOnWorker() == SQLITE_OK)
            closedWithoutPublication();
        throw;
    }
}

} // namespace orot::storage
