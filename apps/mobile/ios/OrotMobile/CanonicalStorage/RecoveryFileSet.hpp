#pragma once

#include <array>
#include <cerrno>
#include <copyfile.h>
#include <fcntl.h>
#include <functional>
#include <optional>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <sys/clonefile.h>
#include <unistd.h>
#include <utility>

namespace orot::storage {

// An existing app startup owner must hold its exclusive reservation across the
// capture, authentication of the scratch file set, and opening the original.
// No SQLite operation touches the original while the key is unverified.
// File metadata is a continuity witness under that reservation, not an
// alternative to owner exclusion. Scratch storage must already be protected
// and excluded from device backup by the caller's existing directory owner.
class RecoveryFileSet final {
    struct Stamp {
        dev_t device;
        ino_t inode;
        off_t size;
        timespec modified;
        timespec changed;

        bool operator==(const Stamp &other) const {
            return device == other.device && inode == other.inode && size == other.size &&
                   modified.tv_sec == other.modified.tv_sec &&
                   modified.tv_nsec == other.modified.tv_nsec &&
                   changed.tv_sec == other.changed.tv_sec &&
                   changed.tv_nsec == other.changed.tv_nsec;
        }
    };
    struct FileDescriptor {
        int fd;
        ~FileDescriptor() {
            if (fd >= 0)
                close(fd);
        }
        FileDescriptor(const FileDescriptor &) = delete;
        FileDescriptor &operator=(const FileDescriptor &) = delete;
        explicit FileDescriptor(int value) : fd(value) {}
    };

  public:
    using Current = std::function<bool()>;
    static RecoveryFileSet capture(std::string path, Current currentOwner) {
        RecoveryFileSet result(std::move(path), std::move(currentOwner));
        if (!result.ownerCurrent_ || !result.ownerCurrent_())
            throw std::runtime_error("Recovery owner unavailable");
        result.stamps_ = result.readStamps();
        if (!result.stamps_[0] || !result.current())
            throw std::runtime_error("Recovery database unavailable");
        return result;
    }

    bool current() const { return ownerCurrent_() && readStamps() == stamps_ && ownerCurrent_(); }
    bool hasMainBytes() const { return stamps_[0] && stamps_[0]->size > 0; }

    // The scratch path must be fresh, already within the selected owner's
    // protected private directory. Never copy the shared-memory WAL index:
    // official SQLite rebuilds it from the copied WAL; its original identity
    // still belongs to the observed file set.
    void copyTo(const std::string &scratch) const {
        if (!current())
            throw std::runtime_error("Recovery file set changed");
        for (std::size_t i = 0; i < suffixes_.size(); ++i) {
            if (!stamps_[i] || i == 2)
                continue;
            if (!ownerCurrent_())
                throw std::runtime_error("Recovery owner retired");
            FileDescriptor from(
                open((path_ + suffixes_[i]).c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW));
            if (from.fd < 0 || readDescriptor(from.fd) != *stamps_[i])
                throw std::runtime_error("Recovery source changed");
            const auto target = scratch + suffixes_[i];
            // Apple's public descriptor clone creates a new inode, sharing
            // blocks only until either file changes. On iOS APFS this avoids
            // a full database byte copy at launch. Only unsupported or
            // different filesystems use the existing exclusive byte copy.
            if (fclonefileat(from.fd, AT_FDCWD, target.c_str(),
                             CLONE_NOFOLLOW | CLONE_NOOWNERCOPY) != 0) {
                const int failure = errno;
                if (failure != ENOTSUP && failure != EXDEV)
                    throw std::runtime_error("Recovery scratch clone unavailable");
                FileDescriptor to(open(target.c_str(),
                                       O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600));
                if (to.fd < 0 || fcopyfile(from.fd, to.fd, nullptr, COPYFILE_DATA) != 0)
                    throw std::runtime_error("Recovery scratch copy unavailable");
            }
            if (readDescriptor(from.fd) != *stamps_[i])
                throw std::runtime_error("Recovery source changed");
        }
        if (!current())
            throw std::runtime_error("Recovery file set changed");
    }

  private:
    RecoveryFileSet(std::string path, Current currentOwner)
        : path_(std::move(path)), ownerCurrent_(std::move(currentOwner)) {}

    static Stamp fromStat(const struct stat &info) {
        if (!S_ISREG(info.st_mode))
            throw std::runtime_error("Recovery file unavailable");
        return {info.st_dev, info.st_ino, info.st_size, info.st_mtimespec, info.st_ctimespec};
    }
    static Stamp readDescriptor(int fd) {
        struct stat info{};
        if (fstat(fd, &info) != 0)
            throw std::runtime_error("Recovery source unavailable");
        return fromStat(info);
    }
    std::array<std::optional<Stamp>, 4> readStamps() const {
        std::array<std::optional<Stamp>, 4> result{};
        for (std::size_t i = 0; i < suffixes_.size(); ++i) {
            struct stat info{};
            if (lstat((path_ + suffixes_[i]).c_str(), &info) == 0)
                result[i] = fromStat(info);
            else if (errno != ENOENT)
                throw std::runtime_error("Recovery file unavailable");
        }
        return result;
    }

    static constexpr std::array<const char *, 4> suffixes_ = {"", "-wal", "-shm", "-journal"};
    std::string path_;
    Current ownerCurrent_;
    std::array<std::optional<Stamp>, 4> stamps_{};
};

} // namespace orot::storage
