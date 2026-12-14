#include "LocalMedGemmaInstallFileIdentity.h"

#include <sys/file.h>

namespace orot::model_install {
using namespace install_file_identity;

HeldRuntimeAsset::~HeldRuntimeAsset() {
    if (file_ >= 0)
        close(file_);
}
HeldRuntimeAsset::Guard::~Guard() { close(fd); }

int HeldRuntimeAsset::takeFD(RuntimeHashOwner owner) {
    if (file_ < 0 || !owner.current() || !reproof_(file_, owner))
        return -1;
    const int result = file_;
    file_ = -1;
    // The vendor lane may quarantine the engine past the worker lifetime.
    // It keeps the independent publication guard, never the borrowed witness.
    reproof_ = nullptr;
    return result;
}

std::unique_ptr<HeldRuntimeAsset>
InstallStore::holdRuntimeAsset(std::shared_ptr<InstallStore> owner, const ExactAsset &asset,
                               const RuntimeHashOwner *admittedOwner) {
    if (!owner || !owner->port_.hashCancellable || !admittedOwner || !admittedOwner->current())
        return {};
    const RuntimeHashOwner admitted = *admittedOwner;
    std::unique_lock lock(owner->marker_, std::try_to_lock);
    if (!lock.owns_lock() || !admitted.current())
        return {};
    Descriptor guard(
        openat(owner->root_, "commit.lock", O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    if (!owner->guardCurrent(guard.fd) || flock(guard.fd, LOCK_SH | LOCK_NB) != 0 ||
        !owner->guardCurrent(guard.fd))
        return {};
    const auto marker = owner->readMarker();
    if (!marker || marker->empty() || marker->substr(33) != asset.manifestIdentity)
        return {};
    const auto installed = "model-" + marker->substr(0, 32);
    Descriptor source(
        openat(owner->root_, installed.c_str(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    struct stat found{};
    // The official native issuer owns one worker and its cancellation. On that
    // path bind protected inode and marker metadata now; hash the same held FD
    // just once in takeFD(), using the worker's live cancellation predicate.
    const bool matched =
        file(source.fd, found) && found.st_size >= 0 &&
        static_cast<std::uint64_t>(found.st_size) == asset.byteCount && owner->port_.policy &&
        owner->port_.policy(source.fd, false, owner->port_.context) && admitted.current();
    if (!matched || (found.st_mode & 0222) != 0 || !named(owner->root_, installed, found) ||
        owner->readMarker() != marker || !owner->guardCurrent(guard.fd) ||
        lseek(source.fd, 0, SEEK_SET) != 0)
        return {};

    // No second open by path: reprove on this retained inode and independent
    // guard at transfer. A canonical writer cannot advance while the independent
    // shared flock is held. Out-of-band pre-launch changes are denied too.
    auto readGuard = std::make_shared<HeldRuntimeAsset::Guard>(guard.fd);
    guard.fd = -1;
    auto stillCurrent = [owner, marker, installed, asset, found, readGuard,
                         admitted](int fd, RuntimeHashOwner turn) {
        if (turn.owner != admitted.owner || turn.shouldContinue != admitted.shouldContinue)
            return false;
        // A different same-store read may already be hashing under marker_.
        // This active worker must release its held fd/flock rather than queue
        // outside the cancellation-aware digest. A fresh turn can try again.
        std::unique_lock current(owner->marker_, std::try_to_lock);
        if (!current.owns_lock())
            return false;
        struct stat now{};
        const auto digest = [turn, port = owner->port_](int file, unsigned char *output) {
            return port.hashCancellable(file, output, port.context, turn.owner,
                                        turn.shouldContinue);
        };
        return turn.current() && owner->guardCurrent(readGuard->fd) &&
               owner->readMarker() == marker && file(fd, now) && same(found, now) &&
               named(owner->root_, installed, now) &&
               sameAssetWith(fd, asset, owner->port_, now, digest) && turn.current() &&
               same(found, now) && lseek(fd, 0, SEEK_SET) == 0 &&
               named(owner->root_, installed, now) && owner->readMarker() == marker &&
               owner->guardCurrent(readGuard->fd);
    };
    auto lease = std::unique_ptr<HeldRuntimeAsset>(
        new HeldRuntimeAsset(source.fd, std::move(readGuard), std::move(stillCurrent)));
    source.fd = -1;
    return lease;
}
} // namespace orot::model_install
