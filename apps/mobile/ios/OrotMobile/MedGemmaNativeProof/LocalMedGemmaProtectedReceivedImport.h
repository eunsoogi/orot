#pragma once
#include "LocalMedGemmaInstallStore.h"
#include "LocalMedGemmaReceivedImportProof.h"

namespace orot::model_install {

// Import authority comes only from the ticket's exact native Swift binding.
// No independent caller-owned boolean participates in the commit admission.

enum class ProtectedReceivedImportStatus {
    rejected,
    retired,
    insufficientSpace,
    storageUnavailable,
    installed,
    installedSyncUnknown,
};

struct ProtectedReceivedImportResult {
    ProtectedReceivedImportStatus status;
    std::optional<ExactAsset> localIdentity;
};

class ProtectedReceivedImport final {
  public:
    static ProtectedReceivedImportResult
    InstallOfficial(InstallStore &, std::unique_ptr<ReceivedImportProof>, std::string generation);
    /// Bounded, read-only installed identity metadata; not model readiness.
    /// Existing full held-FD integrity verification is still required for use.
    static std::optional<ExactAsset> ReadOfficialPublishedIdentity(InstallStore &);
    static std::unique_ptr<HeldRuntimeAsset> HoldOfficial(std::shared_ptr<InstallStore>,
                                                          RuntimeHashOwner);
#ifdef OROT_MEDGEMMA_IMPORT_HOST_TEST
    static ProtectedReceivedImportResult
    InstallHostFixture(InstallStore &, std::unique_ptr<ReceivedImportProof>, std::string generation,
                       std::uint64_t fixtureBytes,
                       std::optional<std::uint64_t> fixedCapacityCeiling = std::nullopt);
    static std::optional<ExactAsset> ReadHostFixtureIdentity(InstallStore &,
                                                             std::uint64_t fixtureBytes);
#endif

  private:
    static std::optional<ExactAsset> readIdentity(InstallStore &, std::uint64_t exactBytes);
    static ProtectedReceivedImportResult install(InstallStore &,
                                                 std::unique_ptr<ReceivedImportProof>, std::string,
                                                 std::uint64_t exactBytes,
                                                 std::optional<std::uint64_t> fixedCapacityCeiling);
};

} // namespace orot::model_install
