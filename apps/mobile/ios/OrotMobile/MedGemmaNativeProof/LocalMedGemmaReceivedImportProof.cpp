#include "LocalMedGemmaReceivedImportProof.h"

extern "C" {
void *OrotLocalMedGemmaImportProofClaim(std::uint64_t, std::uint64_t);
bool OrotLocalMedGemmaImportProofScopeIsCurrent(void *);
bool OrotLocalMedGemmaImportProofHasDescriptor(void *);
bool OrotLocalMedGemmaImportProofCopyDigest(void *, std::uint8_t *);
bool OrotLocalMedGemmaImportProofClaimPublication(void *);
void OrotLocalMedGemmaImportProofRetire(void *);
int OrotLocalMedGemmaImportProofTakeFD(void *, void *, bool (*)(void *));
void OrotLocalMedGemmaImportProofRelease(void *);
}

namespace orot::model_install {
std::unique_ptr<ReceivedImportProof> ReceivedImportProof::Claim(std::uint64_t high,
                                                                std::uint64_t low) {
    auto raw = std::unique_ptr<void, decltype(&OrotLocalMedGemmaImportProofRelease)>(
        OrotLocalMedGemmaImportProofClaim(high, low), OrotLocalMedGemmaImportProofRelease);
    if (!raw)
        return {};
    auto result = std::unique_ptr<ReceivedImportProof>(new ReceivedImportProof(raw.get()));
    (void)raw.release();
    return result;
}
ReceivedImportProof::~ReceivedImportProof() { OrotLocalMedGemmaImportProofRelease(proof_); }
bool ReceivedImportProof::current() const noexcept {
    return OrotLocalMedGemmaImportProofScopeIsCurrent(proof_);
}
bool ReceivedImportProof::hasDescriptor() const noexcept {
    return OrotLocalMedGemmaImportProofHasDescriptor(proof_);
}
bool ReceivedImportProof::copyLocalDigest(std::uint8_t *digest) const noexcept {
    return digest && OrotLocalMedGemmaImportProofCopyDigest(proof_, digest);
}
bool ReceivedImportProof::claimPublication() const noexcept {
    return OrotLocalMedGemmaImportProofClaimPublication(proof_);
}
void ReceivedImportProof::retire() const noexcept { OrotLocalMedGemmaImportProofRetire(proof_); }
int ReceivedImportProof::takeFD(void *owner, StillCurrent stillCurrent) const noexcept {
    if (!owner || !stillCurrent || !stillCurrent(owner) || !current())
        return -1;
    return OrotLocalMedGemmaImportProofTakeFD(proof_, owner, stillCurrent);
}
} // namespace orot::model_install
