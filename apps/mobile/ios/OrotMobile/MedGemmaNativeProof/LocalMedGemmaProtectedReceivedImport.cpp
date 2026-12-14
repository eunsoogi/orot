#include "LocalMedGemmaProtectedReceivedImport.h"
#include "LocalMedGemmaInstallFileIdentity.h"
#include "LocalMedGemmaPreparationCapacity.h"
#include <cerrno>
#include <sys/statvfs.h>
#include <sys/file.h>
#include <sys/xattr.h>

extern "C" bool orot_local_medgemma_manifest_sha256(const unsigned char *, std::size_t,
                                                    unsigned char *);

namespace orot::model_install {

std::unique_ptr<HeldRuntimeAsset>
ProtectedReceivedImport::HoldOfficial(std::shared_ptr<InstallStore> store, RuntimeHashOwner owner) {
    if (!store || !owner.current())
        return {};
    auto identity = ReadOfficialPublishedIdentity(*store);
    if (!identity || !owner.current())
        return {};
    return InstallStore::holdRuntimeAsset(std::move(store), *identity, &owner);
}

namespace {
using namespace preparation_capacity;
constexpr auto identityDomain = "orot.local.medgemma.official-received-install.v1\n"
                                "https://huggingface.co\n"
                                "litert-community\nmedgemma-2-e4b-it-litert-lm\n"
                                "077ef7b1dcf9f25bc846966d45fbe7f9264a3ddc\n"
                                "medgemma-2-e4b-it.litertlm\nlitert-lm-v2-cpu\n";
constexpr auto hex = "0123456789abcdef";
std::string hexDigest(const Digest &digest) {
    std::string result;
    result.reserve(2 * digest.size());
    for (const auto byte : digest) {
        result += hex[byte >> 4];
        result += hex[byte & 15];
    }
    return result;
}
#ifdef __APPLE__
constexpr auto provenanceName = "app.orot.medgemma.install.identity.v1";
#else
constexpr auto provenanceName = "user.app.orot.medgemma.install.identity.v1";
#endif

std::optional<ExactAsset> assetForLocalDigest(uint64_t bytes, Digest digest) {
    const std::string canonical =
        std::string(identityDomain) + std::to_string(bytes) + "\n" + hexDigest(digest) + "\n";
    Digest identity{};
    if (!orot_local_medgemma_manifest_sha256(
            reinterpret_cast<const unsigned char *>(canonical.data()), canonical.size(),
            identity.data()))
        return {};
    return ExactAsset{bytes, digest, hexDigest(identity)};
}

std::string provenance(const struct stat &file, uint64_t bytes, const Digest &digest) {
    return "orot-installed-local-v1:" + std::to_string(static_cast<int64_t>(file.st_dev)) + ":" +
           std::to_string(static_cast<uint64_t>(file.st_ino)) + ":" + std::to_string(bytes) + ":" +
           hexDigest(digest);
}

std::optional<Digest> readLocalProvenance(int fd, const struct stat &file, uint64_t bytes) {
    char buffer[256]{};
#ifdef __APPLE__
    const auto count = fgetxattr(fd, provenanceName, buffer, sizeof(buffer), 0, 0);
#else
    const auto count = fgetxattr(fd, provenanceName, buffer, sizeof(buffer));
#endif
    if (count <= 64 || count > static_cast<ssize_t>(sizeof(buffer)))
        return {};
    const std::string text(buffer, static_cast<size_t>(count));
    const auto digit = [](char c) {
        return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
    };
    Digest digest{};
    auto at = static_cast<size_t>(count - 64);
    for (auto &byte : digest) {
        const int hi = digit(text[at++]), lo = digit(text[at++]);
        if (hi < 0 || lo < 0)
            return {};
        byte = static_cast<unsigned char>((hi << 4) | lo);
    }
    return text == provenance(file, bytes, digest) ? std::optional(digest) : std::nullopt;
}

struct Gate {
    const ReceivedImportProof &proof;
    const ExactAsset *asset = nullptr;
    bool current() const noexcept { return proof.current(); }
    static bool continueWork(void *raw) { return static_cast<Gate *>(raw)->current(); }
    static bool progress(const void *raw) noexcept {
        return static_cast<const Gate *>(raw)->current();
    }
    static bool saveProvenance(int fd, const void *raw) {
        auto &gate = *static_cast<const Gate *>(raw);
        struct stat file{};
        if (!gate.current() || !gate.asset || !install_file_identity::file(fd, file) ||
            file.st_size <= 0 || static_cast<uint64_t>(file.st_size) != gate.asset->byteCount)
            return false;
        const auto receipt = provenance(file, gate.asset->byteCount, gate.asset->sha256);
#ifdef __APPLE__
        return fsetxattr(fd, provenanceName, receipt.data(), receipt.size(), 0, XATTR_CREATE) == 0;
#else
        return fsetxattr(fd, provenanceName, receipt.data(), receipt.size(), XATTR_CREATE) == 0;
#endif
    }
    static bool admitPublication(const void *raw) noexcept {
        auto &gate = *static_cast<const Gate *>(raw);
        // This cut consumes the Swift holder's matching sticky generation, not
        // just a cancellation sample before the store's genuine marker rename.
        return gate.proof.claimPublication();
    }
};
using Status = ProtectedReceivedImportStatus;

ProtectedReceivedImportResult denied(Status status) { return {status, std::nullopt}; }
} // namespace

ProtectedReceivedImportResult ProtectedReceivedImport::InstallOfficial(
    InstallStore &store, std::unique_ptr<ReceivedImportProof> proof, std::string generation) {
    return install(store, std::move(proof), std::move(generation), officialBytes, std::nullopt);
}

#ifdef OROT_MEDGEMMA_IMPORT_HOST_TEST
ProtectedReceivedImportResult ProtectedReceivedImport::InstallHostFixture(
    InstallStore &store, std::unique_ptr<ReceivedImportProof> proof, std::string generation,
    std::uint64_t fixtureBytes, std::optional<std::uint64_t> fixedCapacityCeiling) {
    if (!fixtureBytes || fixtureBytes > 1024 * 1024)
        return denied(Status::rejected);
    return install(store, std::move(proof), std::move(generation), fixtureBytes,
                   fixedCapacityCeiling);
}
#endif

ProtectedReceivedImportResult
ProtectedReceivedImport::install(InstallStore &store, std::unique_ptr<ReceivedImportProof> proof,
                                 std::string generation, uint64_t exactBytes,
                                 std::optional<uint64_t> fixedCapacityCeiling) {
    if (!proof || !proof->current())
        return denied(Status::retired);
    if (!store.port_.hashCancellable || !store.port_.policy)
        return denied(Status::rejected);
    // Space for one detached candidate plus reserve. The already received
    // inode (and any prior installation) is not copied here or deleted.
    struct statvfs storage{};
    const uint64_t needed = additionalFreeSpace(exactBytes, false);
    if (fstatvfs(store.root_, &storage) != 0)
        return denied(Status::storageUnavailable);
    const auto capacity = classifySpace(needed, storage.f_frsize, storage.f_bavail);
    if (capacity == SpaceAdmission::unavailable)
        return denied(Status::storageUnavailable);
    if (capacity == SpaceAdmission::insufficient ||
        (fixedCapacityCeiling && *fixedCapacityCeiling < needed))
        return denied(Status::insufficientSpace);

    Gate gate{*proof};
    install_file_identity::Descriptor input(proof->takeFD(&gate, Gate::continueWork));
    if (input.fd < 0 || !gate.current())
        return denied(gate.current() ? Status::rejected : Status::retired);
    struct stat before{};
    if (!install_file_identity::file(input.fd, before) || (before.st_mode & 0777) != 0400 ||
        before.st_nlink != 1 || before.st_size <= 0 ||
        static_cast<uint64_t>(before.st_size) != exactBytes ||
        !store.port_.policy(input.fd, false, store.port_.context))
        return denied(Status::rejected);

    Digest measured{};
    if (!proof->copyLocalDigest(measured.data()) || !gate.current())
        return denied(Status::retired);
    const auto asset = assetForLocalDigest(exactBytes, measured);
    if (!asset)
        return denied(Status::rejected);
    // No intermediate stage file is created. The existing installer reads
    // the original exact held receipt FD directly into its exclusive candidate.
    auto attempt = store.beginCopyAttempt(std::move(generation), *asset, false);
    if (!attempt)
        return denied(Status::rejected);
    if (!gate.current()) {
        attempt->retire();
        return denied(Status::retired);
    }
    gate.asset = &*asset;
    const InstallStore::HeldExternalRead exactSource{input.fd};
    switch (store.install(*attempt, Gate::admitPublication, &gate, Gate::progress,
                          Gate::saveProvenance, &exactSource)) {
    case Publication::installed:
        return {Status::installed, asset};
    case Publication::installedSyncUnknown:
        return {Status::installedSyncUnknown, asset};
    case Publication::retired:
        return denied(Status::retired);
    case Publication::insufficientSpace:
        return denied(Status::insufficientSpace);
    default:
        return denied(Status::rejected);
    }
}

std::optional<ExactAsset>
ProtectedReceivedImport::ReadOfficialPublishedIdentity(InstallStore &store) {
    return readIdentity(store, officialBytes);
}

#ifdef OROT_MEDGEMMA_IMPORT_HOST_TEST
std::optional<ExactAsset> ProtectedReceivedImport::ReadHostFixtureIdentity(InstallStore &store,
                                                                           uint64_t fixtureBytes) {
    if (!fixtureBytes || fixtureBytes > 1024 * 1024)
        return {};
    return readIdentity(store, fixtureBytes);
}
#endif

std::optional<ExactAsset> ProtectedReceivedImport::readIdentity(InstallStore &store,
                                                                uint64_t exactBytes) {
    std::unique_lock lock(store.marker_, std::try_to_lock);
    if (!lock.owns_lock())
        return {};
    using namespace install_file_identity;
    Descriptor guard(
        openat(store.root_, "commit.lock", O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    if (!store.guardCurrent(guard.fd) || flock(guard.fd, LOCK_SH | LOCK_NB) != 0 ||
        !store.guardCurrent(guard.fd))
        return {};
    const auto marker = store.readMarker();
    if (!marker || marker->empty())
        return {};
    const std::string installed = "model-" + marker->substr(0, 32);
    Descriptor fd(
        openat(store.root_, installed.c_str(), O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC));
    struct stat first{}, last{};
    if (!file(fd.fd, first) || first.st_nlink != 1 || (first.st_mode & 0777) != 0400 ||
        first.st_size <= 0 || static_cast<uint64_t>(first.st_size) != exactBytes ||
        !store.port_.policy(fd.fd, false, store.port_.context))
        return {};
    const auto digest = readLocalProvenance(fd.fd, first, exactBytes);
    const auto asset = digest ? assetForLocalDigest(exactBytes, *digest) : std::nullopt;
    if (!asset || asset->manifestIdentity != marker->substr(33) || !file(fd.fd, last) ||
        !same(first, last) || !named(store.root_, installed, last) ||
        store.readMarker() != marker || !store.guardCurrent(guard.fd))
        return {};
    return asset;
}

} // namespace orot::model_install
