#include "LocalMedGemmaInstallStore.h"
#include "LocalMedGemmaInstallFileIdentity.h"
#include "LocalMedGemmaInstallStoreInternal.h"
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <unistd.h>
namespace orot::model_install {
using namespace install_file_identity;
using namespace install_store_internal;
namespace {
static bool allowedId(const std::string &id, std::size_t count = 32) {
    if (id.size() != count)
        return false;
    for (char c : id)
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
            return false;
    return true;
}
static ssize_t readBytes(int fd, void *bytes, size_t size) {
    ssize_t count;
    do {
        count = read(fd, bytes, size);
    } while (count < 0 && errno == EINTR);
    return count;
}
} // namespace
Attempt::~Attempt() {
    if (staged_ >= 0) {
        unlinkOwned(root_, stagingName(), staged_);
        close(staged_);
    }
    close(root_);
}
bool Attempt::append(const unsigned char *bytes, std::size_t count, std::uint64_t offset) {
    std::lock_guard lock(writer_);
    if (staged_ < 0 || !bytes || count == 0 || retired() || used_ || offset != written_ ||
        count > asset_.byteCount - written_)
        return false;
    std::size_t persisted = 0;
    while (persisted < count && !retired()) {
        const auto n = pwrite(staged_, bytes + persisted, count - persisted,
                              static_cast<off_t>(offset + persisted));
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            break;
        persisted += static_cast<std::size_t>(n);
    }
    written_ += persisted;
    return persisted == count && !retired();
}
void Attempt::retire() { lifecycle_.fetch_or(retiredBit); }
std::string Attempt::stagingName() const { return "stage-" + id_; }
InstallStore::InstallStore(int root, int preparedGuard, Port port)
    : root_(fcntl(root, F_DUPFD_CLOEXEC, 0)), fixedGuard_(fcntl(preparedGuard, F_DUPFD_CLOEXEC, 0)),
      port_(port) {}
InstallStore::~InstallStore() {
    if (fixedGuard_ >= 0)
        close(fixedGuard_);
    if (root_ >= 0)
        close(root_);
}
bool InstallStore::guardCurrent(int independent) const {
    struct stat expected{}, opened{};
    return file(fixedGuard_, expected) && expected.st_size == 0 && file(independent, opened) &&
           same(expected, opened) && named(root_, guardName, expected) &&
           port_.policy(independent, false, port_.context);
}
// Null means invalid/unreadable, while empty is an authoritative absent marker.
std::optional<std::string> InstallStore::readMarker() const {
    struct stat parent{};
    if (root_ < 0 || !port_.hash || !port_.policy || fstat(root_, &parent) != 0 ||
        !S_ISDIR(parent.st_mode) || !port_.policy(root_, false, port_.context) ||
        !guardCurrent(fixedGuard_))
        return {};
    Descriptor marker(openat(root_, active, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    if (marker.fd < 0)
        return errno == ENOENT ? std::optional(std::string{}) : std::nullopt;
    struct stat bytes{};
    if (!file(marker.fd, bytes) || bytes.st_size != 97 ||
        !port_.policy(marker.fd, false, port_.context))
        return {};
    char id[98]{};
    if (readBytes(marker.fd, id, sizeof(id)) != 97 || !named(root_, active, bytes))
        return {};
    std::string stamp(id, 97);
    return stamp[32] == ':' && allowedId(stamp.substr(0, 32)) && allowedId(stamp.substr(33), 64)
               ? std::optional(stamp)
               : std::nullopt;
}
std::unique_ptr<Attempt> InstallStore::begin(std::string generation, ExactAsset asset) {
    return beginCopyAttempt(std::move(generation), std::move(asset), true);
}
std::unique_ptr<Attempt> InstallStore::beginCopyAttempt(std::string generation, ExactAsset asset,
                                                        bool ownStage) {
    std::lock_guard lock(marker_);
    const auto current = readMarker();
    if (!allowedId(generation) || asset.byteCount == 0 || asset.byteCount > INT64_MAX ||
        !allowedId(asset.manifestIdentity, 64) || !current ||
        current->substr(0, 32) == generation || !ownedGenerations_.insert(generation).second)
        return {};
    for (const auto *prefix : {"stage-", "candidate-", "model-", "marker-"}) {
        struct stat stale{};
        if (fstatat(root_, (prefix + generation).c_str(), &stale, AT_SYMLINK_NOFOLLOW) == 0 ||
            errno != ENOENT)
            return {};
    }
    const auto staging = "stage-" + generation;
    const auto attemptRoot = fcntl(root_, F_DUPFD_CLOEXEC, 0);
    if (attemptRoot < 0)
        return {};
    const auto staged = ownStage ? openat(root_, staging.c_str(),
                                          O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600)
                                 : -1;
    if (ownStage && staged < 0) {
        close(attemptRoot);
        return {};
    }
    auto attempt = std::unique_ptr<Attempt>(new Attempt(
        owner_, attemptRoot, staged, std::move(generation), *current, std::move(asset)));
    return (!ownStage || port_.policy(staged, true, port_.context)) ? std::move(attempt) : nullptr;
}
bool InstallStore::verifyStage(Attempt &attempt) {
    if (attempt.owner_ != owner_ || attempt.staged_ < 0)
        return false;
    std::lock_guard fence(attempt.writer_);
    struct stat source{};
    return !attempt.retired() && !attempt.used_ && attempt.written_ == attempt.asset_.byteCount &&
           sameAsset(attempt.staged_, attempt.asset_, port_, source) &&
           named(root_, attempt.stagingName(), source) && !attempt.retired();
}
std::optional<std::string> InstallStore::readInstalled(ExactAsset asset) {
    std::lock_guard lock(marker_);
    const auto marker = readMarker();
    if (!marker || marker->empty() || marker->substr(33) != asset.manifestIdentity)
        return {};
    const auto generation = marker->substr(0, 32);
    const auto installed = "model-" + generation;
    Descriptor source(
        openat(root_, installed.c_str(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    struct stat found{};
    if (!sameAsset(source.fd, asset, port_, found) || (found.st_mode & 0222) != 0 ||
        !named(root_, installed, found) || readMarker() != marker)
        return {};
    return generation;
}
} // namespace orot::model_install
