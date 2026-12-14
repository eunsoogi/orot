#pragma once

#include "LocalMedGemmaHashBlocks.h"

#include <array>
#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_set>

namespace orot::litert {
class LocalEngineLease;
}

namespace orot::model_install {

using Digest = std::array<unsigned char, 32>;
using HashFile = bool (*)(int descriptor, unsigned char output[32], void *context);
using CancellableHashFile = bool (*)(int descriptor, unsigned char output[32], void *hashContext,
                                     void *owner, OrotModelHashShouldContinue shouldContinue);

struct RuntimeHashOwner {
    void *owner;
    OrotModelHashShouldContinue shouldContinue;
    bool current() const { return owner && shouldContinue && shouldContinue(owner); }
};
using FilePolicy = bool (*)(int descriptor, bool prepareNew, void *context);

struct ExactAsset {
    std::uint64_t byteCount;
    Digest sha256;
    std::string manifestIdentity;
};
struct Port {
    HashFile hash;
    FilePolicy policy;
    void *context;
    // Runtime reproof requires this port; never silently fall back to a long
    // uncancellable installed-file digest once a native turn owns the read.
    CancellableHashFile hashCancellable = nullptr;
};
enum class Publication { rejected, retired, installed, installedSyncUnknown, insufficientSpace };

class InstallStore;
class NativeModelStageWriter;
class LocalMedGemmaPinnedAcquisition;

/// One-use original descriptor + separate nonblocking shared installed guard.
/// The vendor engine may consume the read FD, but not the publication fence.
class HeldRuntimeAsset final {
  public:
    ~HeldRuntimeAsset();
    HeldRuntimeAsset(const HeldRuntimeAsset &) = delete;
    HeldRuntimeAsset &operator=(const HeldRuntimeAsset &) = delete;
    std::shared_ptr<const void> retainInstalledGuard() const { return guard_; }

  private:
    friend class InstallStore;
    friend class orot::litert::LocalEngineLease;
    struct Guard {
        explicit Guard(int fd_) : fd(fd_) {}
        ~Guard();
        const int fd;
    };
    using Reproof = std::function<bool(int, RuntimeHashOwner)>;
    HeldRuntimeAsset(int file, std::shared_ptr<const Guard> guard, Reproof reproof)
        : file_(file), guard_(std::move(guard)), reproof_(std::move(reproof)) {}
    int takeFD(RuntimeHashOwner owner);
    int file_;
    const std::shared_ptr<const Guard> guard_;
    Reproof reproof_;
};
class Attempt final {
  public:
    ~Attempt();
    void retire();
    // The descriptor never leaves this owner. A cancelled or already sealed
    // attempt cannot acquire a new stage write, even on late callbacks.
    bool append(const unsigned char *bytes, std::size_t count, std::uint64_t offset);

  private:
    std::string stagingName() const;
    friend class InstallStore;
    friend class NativeModelStageWriter;
    Attempt(std::shared_ptr<const int> owner, int root, int staged, std::string id,
            std::string prior, ExactAsset asset)
        : owner_(std::move(owner)), root_(root), staged_(staged), id_(std::move(id)),
          prior_(std::move(prior)), asset_(std::move(asset)) {}
    std::shared_ptr<const int> owner_;
    const int root_;
    const int staged_;
    const std::string id_;
    const std::string prior_;
    const ExactAsset asset_;
    std::mutex writer_;
    std::uint64_t written_ = 0;
    static constexpr unsigned retiredBit = 1, publicationBit = 2;
    static_assert(std::atomic<unsigned>::is_always_lock_free);
    std::atomic<unsigned> lifecycle_{0};
    bool retired() const { return (lifecycle_.load() & retiredBit) != 0; }
    std::atomic<bool> used_{false};
};

/// One instance per protected native compartment. Callers must not expose
/// root, staging names, descriptors or port callbacks to JavaScript.
class InstallStore final {
  public:
    // A trusted, separate setup must have finished protecting the named
    // commit.lock before any instance opens it. It is never recreated here.
    InstallStore(int root, int preparedGuard, Port port);
    ~InstallStore();
    InstallStore(const InstallStore &) = delete;
    InstallStore &operator=(const InstallStore &) = delete;
    std::unique_ptr<Attempt> begin(std::string generation, ExactAsset asset);
    Publication install(Attempt &attempt) { return install(attempt, nullptr, nullptr); }
    std::optional<std::string> readInstalled(ExactAsset asset);

  private:
    friend class NativeModelTransferCallbacks;
    friend class LocalMedGemmaPinnedAcquisition;
    friend class ProtectedReceivedImport;
    static std::unique_ptr<HeldRuntimeAsset>
    holdRuntimeAsset(std::shared_ptr<InstallStore> owner, const ExactAsset &asset,
                     const RuntimeHashOwner *admittedOwner = nullptr);
    using LivePublication = bool (*)(const void *) noexcept;
    bool verifyStage(Attempt &attempt);
    std::unique_ptr<Attempt> beginCopyAttempt(std::string generation, ExactAsset asset,
                                              bool ownStage);
    // For the verified receive-only importer. This source is borrowed and
    // cannot be reopened, linked, renamed, deleted, or exposed by the store.
    struct HeldExternalRead {
        int fd;
    };
    using PrepareProvenance = bool (*)(int, const void *);
    Publication install(Attempt &attempt, LivePublication live, const void *owner,
                        LivePublication progress = nullptr, PrepareProvenance provenance = nullptr,
                        const HeldExternalRead *received = nullptr);
    int root_;
    int fixedGuard_;
    Port port_;
    const std::shared_ptr<const int> owner_ = std::make_shared<const int>(0);
    std::mutex marker_;
    std::unordered_set<std::string> ownedGenerations_;
    bool guardCurrent(int independent) const;
    std::optional<std::string> readMarker() const;
};

} // namespace orot::model_install
