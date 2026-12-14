#pragma once
#include <cstdint>
#include <memory>

namespace orot::model_install {
/// An import handoff only. This type cannot create HeldRuntimeAsset, write an
/// installed marker, assemble a turn, or dispatch any LiteRT operation.
class ReceivedImportProof final {
  public:
    using StillCurrent = bool (*)(void *);
    static std::unique_ptr<ReceivedImportProof> Claim(std::uint64_t high, std::uint64_t low);
    ~ReceivedImportProof();
    ReceivedImportProof(const ReceivedImportProof &) = delete;
    ReceivedImportProof &operator=(const ReceivedImportProof &) = delete;
    ReceivedImportProof(ReceivedImportProof &&) = delete;
    ReceivedImportProof &operator=(ReceivedImportProof &&) = delete;
    bool current() const noexcept;
    bool hasDescriptor() const noexcept;
    bool copyLocalDigest(std::uint8_t *digest32) const noexcept;
    bool claimPublication() const noexcept;
    void retire() const noexcept;
    int takeFD(void *owner, StillCurrent stillCurrent) const noexcept;

  private:
    explicit ReceivedImportProof(void *proof) : proof_(proof) {}
    void *const proof_;
};
} // namespace orot::model_install
