#include "LocalMedGemmaInstallStore.h"
#include "LocalMedGemmaInstallStoreInternal.h"
#include "LocalMedGemmaInstallFileIdentity.h"
#include "LocalMedGemmaInstallWriteAll.h"
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <unistd.h>
namespace orot::model_install {
using namespace install_file_identity;
using namespace install_store_internal;

Publication InstallStore::install(Attempt &attempt, LivePublication live, const void *owner,
                                  LivePublication progress, PrepareProvenance provenance,
                                  const HeldExternalRead *received) {
    const auto current = [&] { return !attempt.retired() && (!progress || progress(owner)); };
    // Only exact write/sync errno before the active marker rename is actionable.
    const auto writeFailure = [&](int error) {
        if (!received || error != ENOSPC)
            return Publication::rejected;
        return !current() ? Publication::retired : Publication::insufficientSpace;
    };
    if (attempt.owner_ != owner_ || attempt.used_.exchange(true))
        return Publication::rejected;
    if (!current())
        return Publication::retired;
    const auto &asset = attempt.asset_;
    {
        std::lock_guard writerFence(attempt.writer_);
        if (received) {
            if (attempt.staged_ >= 0 || attempt.written_ != 0 || received->fd < 0 || !live ||
                !progress || !provenance)
                return Publication::rejected;
        } else if (attempt.staged_ < 0 || attempt.written_ != asset.byteCount)
            return Publication::rejected;
    }
    const auto staging = attempt.stagingName(), candidate = "candidate-" + attempt.id_;
    const auto installed = "model-" + attempt.id_, next = "marker-" + attempt.id_;
    const auto input = received ? received->fd : attempt.staged_;
    const auto currentlyNamedSource = [&](const struct stat &identity) {
        if (!received)
            return named(root_, staging, identity);
        const auto flags = fcntl(input, F_GETFL);
        // The typed Swift importer already holds a shared file lock and the
        // exact received directory. Its final live callback rechecks the
        // canonical receipt while this store still holds its writer guard.
        return flags >= 0 && (flags & O_ACCMODE) == O_RDONLY && identity.st_nlink == 1 &&
               (identity.st_mode & 0777) == 0400;
    };
    struct stat source{};
    if (!file(input, source) || !currentlyNamedSource(source) || source.st_size <= 0 ||
        static_cast<std::uint64_t>(source.st_size) != asset.byteCount ||
        !port_.policy(input, false, port_.context))
        return Publication::rejected;
    Descriptor output(
        openat(root_, candidate.c_str(), O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600));
    if (output.fd < 0)
        return Publication::rejected;
    bool candidateNamed = true, installedNamed = false, markerNamed = false, visible = false;
    int markerFd = -1;
    struct Cleanup {
        int root, output;
        const int &markerFd;
        const std::string &candidate, &installed, &marker;
        const bool &candidateNamed, &installedNamed, &markerNamed, &visible;
        ~Cleanup() {
            if (candidateNamed)
                unlinkOwned(root, candidate, output);
            if (installedNamed && !visible)
                unlinkOwned(root, installed, output);
            if (markerNamed)
                unlinkOwned(root, marker, markerFd);
            if (markerFd >= 0)
                close(markerFd);
        }
    } cleanup{root_, output.fd,      markerFd,       candidate,   installed,
              next,  candidateNamed, installedNamed, markerNamed, visible};
    if (!port_.policy(output.fd, true, port_.context))
        return Publication::rejected;
    // Copy into a store-owned exclusive file. A preexisting writer of the
    // input cannot mutate the detached candidate after the cryptographic check.
    unsigned char buffer[64 * 1024];
    std::uint64_t copied = 0;
    while (current()) {
        const auto n = pread(input, buffer, sizeof(buffer), static_cast<off_t>(copied));
        if (n < 0 && errno == EINTR)
            continue;
        if (n == 0)
            break;
        if (n < 0 || static_cast<std::uint64_t>(n) > asset.byteCount - copied)
            return Publication::rejected;
        int writeError = 0;
        if (!writeAll(output.fd, buffer, static_cast<size_t>(n), &writeError))
            return writeFailure(writeError);
        copied += static_cast<std::uint64_t>(n);
    }
    if (!current())
        return Publication::retired;
    struct stat afterSource{};
    if (copied != asset.byteCount || !file(input, afterSource) || !same(source, afterSource) ||
        !currentlyNamedSource(afterSource) || !port_.policy(input, false, port_.context) ||
        (provenance && !provenance(output.fd, owner)) || fchmod(output.fd, 0400) != 0)
        return Publication::rejected;
    if (fsync(output.fd) != 0)
        return writeFailure(errno);
    struct stat sealed{};
    struct CopyGate {
        const Attempt &attempt;
        LivePublication progress;
        const void *owner;
    } copyGate{attempt, progress, owner};
    const auto hash = [&](int fd, unsigned char *digest) {
        if (!progress)
            return port_.hash(fd, digest, port_.context);
        return port_.hashCancellable &&
               port_.hashCancellable(fd, digest, port_.context, &copyGate, [](void *opaque) {
                   const auto &gate = *static_cast<const CopyGate *>(opaque);
                   return !gate.attempt.retired() && gate.progress(gate.owner);
               });
    };
    if (!sameAssetWith(output.fd, asset, port_, sealed, hash) || !named(root_, candidate, sealed))
        return !current() ? Publication::retired : Publication::rejected;
    // Each commit opens its own file description: a duplicated descriptor
    // could share flock ownership and admit concurrent writers accidentally.
    std::lock_guard markerLock(marker_);
    Descriptor guardFile(openat(root_, guardName, O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    if (!guardCurrent(guardFile.fd) || flock(guardFile.fd, LOCK_EX | LOCK_NB) != 0 ||
        !guardCurrent(guardFile.fd))
        return Publication::rejected;
    if (!current())
        return Publication::retired;
    if (readMarker() != std::optional(attempt.prior_) || !named(root_, candidate, sealed) ||
        !port_.policy(output.fd, false, port_.context) ||
        linkat(root_, candidate.c_str(), root_, installed.c_str(), 0) != 0)
        return Publication::rejected;
    installedNamed = true;
    if (unlinkat(root_, candidate.c_str(), 0) != 0)
        return Publication::rejected;
    candidateNamed = false;
    if (fsync(root_) != 0)
        return writeFailure(errno);
    markerFd =
        openat(root_, next.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (markerFd < 0)
        return Publication::rejected;
    markerNamed = true;
    const auto markerPayload = attempt.id_ + ":" + asset.manifestIdentity;
    if (!port_.policy(markerFd, true, port_.context))
        return Publication::rejected;
    int markerError = 0;
    if (!writeAll(markerFd, markerPayload.data(), markerPayload.size(), &markerError))
        return writeFailure(markerError);
    if (fchmod(markerFd, 0400) != 0)
        return Publication::rejected;
    if (fsync(markerFd) != 0)
        return writeFailure(errno);
    if (!port_.policy(markerFd, false, port_.context))
        return Publication::rejected;
    struct stat markerStat{}, published{};
    if (!file(markerFd, markerStat) || !named(root_, next, markerStat) ||
        !file(output.fd, published) || !same(sealed, published, true) ||
        !named(root_, installed, published) || !guardCurrent(guardFile.fd) ||
        readMarker() != std::optional(attempt.prior_))
        return Publication::rejected;
    // All blocking preparation and protection checks precede this cut.
    // Sticky retirement is nonwaiting. If it wins, there is no marker rename.
    // If this CAS wins, rename is already admitted; a subsequent UI retirement
    // may hide acknowledgement but must not cause rollback.
    if (live && !live(owner))
        return Publication::retired;
    unsigned unretired = 0;
    if (!attempt.lifecycle_.compare_exchange_strong(unretired, Attempt::publicationBit))
        return Publication::retired;
    if (renameat(root_, next.c_str(), root_, active) != 0)
        return Publication::rejected;
    // Once rename succeeds it is incorrect to report a rollback. fsync
    // failure instead preserves the published generation for exact reproof.
    markerNamed = false;
    visible = true;
    return fsync(root_) == 0 ? Publication::installed : Publication::installedSyncUnknown;
}
} // namespace orot::model_install
