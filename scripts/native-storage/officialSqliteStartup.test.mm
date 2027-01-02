// Characterize stock SQLite startup with synthetic protected-file sets. A
// read-only flag is not assumed to be a non-mutating probe for WAL databases.
#import <SQLCipher/SQLCipher.h>
#include <sys/clonefile.h>
#if defined(OROT_SYNTHETIC_NO_CLONE)
#include <cerrno>
static int syntheticCloneRequests = 0;
static int syntheticUnsupportedClone(int, int, const char *, uint32_t) {
    ++syntheticCloneRequests;
    errno = ENOTSUP;
    return -1;
}
#define fclonefileat syntheticUnsupportedClone
#endif
#include "CanonicalStorage/RecoveryAuthentication.hpp"
#if defined(OROT_SYNTHETIC_NO_CLONE)
#undef fclonefileat
#endif
#include "CanonicalStorage/OrotCanonicalRetirement.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <string>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
#include <vector>

namespace fs = std::filesystem;
using Bytes = std::vector<unsigned char>;
using Snapshot = std::map<std::string, Bytes>;

static Snapshot files(const std::string &path) {
    Snapshot result;
    for (const auto *suffix : {"", "-wal", "-shm", "-journal"}) {
        const auto name = path + suffix;
        if (!fs::exists(name))
            continue;
        std::ifstream stream(name, std::ios::binary);
        assert(stream);
        result.emplace(suffix, Bytes(std::istreambuf_iterator<char>(stream), {}));
    }
    return result;
}

static sqlite3 *open(const std::string &path, const char *key, int flags) {
    sqlite3 *db = nullptr;
    assert(sqlite3_open_v2(path.c_str(), &db, flags | SQLITE_OPEN_FULLMUTEX, nullptr) == SQLITE_OK);
    assert(sqlite3_key(db, key, static_cast<int>(strlen(key))) == SQLITE_OK);
    return db;
}

static int query(sqlite3 *db, const char *sql) {
    return sqlite3_exec(db, sql, nullptr, nullptr, nullptr);
}

static void create(const std::string &path, const char *journalMode) {
    auto *db = open(path, "synthetic-right", SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
    assert(query(db, journalMode) == SQLITE_OK);
    assert(query(db, "CREATE TABLE records(v); INSERT INTO records VALUES(7)") == SQLITE_OK);
    assert(sqlite3_close(db) == SQLITE_OK);
}

static void probe(const std::string &path, const char *key, int flags, bool expected) {
    const auto before = files(path);
    auto *db = open(path, key, flags);
    const int rc = query(db, "SELECT count(*) FROM records");
    int moved = 1;
    const int identity = sqlite3_file_control(db, "main", SQLITE_FCNTL_HAS_MOVED, &moved);
    const auto during = files(path);
    assert(sqlite3_close(db) == SQLITE_OK);
    const auto after = files(path);
    assert((rc == SQLITE_OK) == expected);
    assert(identity == SQLITE_OK && moved == 0);
    std::printf("probe=%s expected=%d rc=%d unchangedDuring=%d unchangedAfter=%d filesDuring=%zu\n",
                path.c_str(), expected, rc, during == before, after == before, during.size());
}

extern char **environ;

int main(int argc, char **argv) {
    if (argc == 3 && std::string(argv[1]) == "interrupted-transaction") {
        auto *db = open(argv[2], "synthetic-right", SQLITE_OPEN_READWRITE);
        assert(query(db, "PRAGMA cache_size=1; BEGIN IMMEDIATE; UPDATE records "
                         "SET v=zeroblob(100000); CREATE TABLE interrupted(x)") == SQLITE_OK);
        _exit(0);
    }
    char base[] = "/tmp/orot-official-startup.XXXXXX";
    assert(mkdtemp(base));
    const std::string clean = std::string(base) + "/clean.db";
    create(clean, "PRAGMA journal_mode=DELETE");
    probe(clean, "synthetic-wrong", SQLITE_OPEN_READONLY, false);
    probe(clean, "synthetic-wrong", SQLITE_OPEN_READWRITE, false);
    probe(clean, "synthetic-right", SQLITE_OPEN_READONLY, true);
    const std::string wal = std::string(base) + "/wal.db";
    create(wal, "PRAGMA journal_mode=WAL");
    probe(wal, "synthetic-wrong", SQLITE_OPEN_READONLY, false);
    probe(wal, "synthetic-wrong", SQLITE_OPEN_READWRITE, false);
    probe(wal, "synthetic-right", SQLITE_OPEN_READONLY, true);
    // A separate process produces a real interrupted rollback-journal transaction.
    // It exits without calling close so a normal SQLite open must settle recovery.
    const std::string hot = std::string(base) + "/hot.db";
    create(hot, "PRAGMA journal_mode=DELETE");
    pid_t child = 0;
    char mode[] = "interrupted-transaction";
    char *args[] = {argv[0], mode, const_cast<char *>(hot.c_str()), nullptr};
    assert(posix_spawn(&child, argv[0], nullptr, nullptr, args, environ) == 0);
    int status = 0;
    assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 0);
    assert(fs::exists(hot + "-journal"));
    probe(hot, "synthetic-wrong", SQLITE_OPEN_READONLY, false);
    const auto originalBeforeScratch = files(hot);
    auto owner = std::make_shared<orot::OrotCanonicalRetirement>();
    const auto original =
        orot::storage::RecoveryFileSet::capture(hot, [owner] { return owner->isLive(); });
    const std::string scratchWrong = std::string(base) + "/scratch-wrong.db";
    original.copyTo(scratchWrong);
    probe(scratchWrong, "synthetic-wrong", SQLITE_OPEN_READWRITE, false);
    assert(files(hot) == originalBeforeScratch && original.current());
    const std::string scratchRight = std::string(base) + "/scratch-right.db";
    original.copyTo(scratchRight);
    probe(scratchRight, "synthetic-right", SQLITE_OPEN_READWRITE, true);
    assert(files(hot) == originalBeforeScratch && original.current());
    auto retired = std::make_shared<orot::OrotCanonicalRetirement>();
    const auto stale =
        orot::storage::RecoveryFileSet::capture(hot, [retired] { return retired->isLive(); });
    retired->retire();
    bool refused = false;
    const std::string refusedPath = std::string(base) + "/refused.db";
    try {
        stale.copyTo(refusedPath);
    } catch (const std::runtime_error &) {
        refused = true;
    }
    assert(refused && !fs::exists(refusedPath) && !stale.current());
    assert(files(hot) == originalBeforeScratch);
    std::puts("scratch recovery: wrong and right key leave original byte/file set unchanged");
    for (const auto &path : {scratchWrong, scratchRight}) {
        for (const auto *suffix : {"", "-journal", "-wal", "-shm"}) {
            const auto file = path + suffix;
            if (fs::exists(file))
                assert(fs::remove(file));
        }
        assert(files(path).empty());
    }
    assert(files(hot) == originalBeforeScratch);
    const auto runRecovery = [&](const std::string &scratch, const char *key) {
        return orot::storage::authenticateRecovery(
            hot, [owner] { return owner->isLive(); }, key,
            {scratch, [] { return true; },
             [&] {
                 for (const auto *suffix : {"", "-journal", "-wal", "-shm"}) {
                     const auto file = scratch + suffix;
                     if (fs::exists(file) && !fs::remove(file))
                         return false;
                 }
                 return files(scratch).empty();
             }});
    };
    const auto rejected = runRecovery(std::string(base) + "/auth-wrong.db", "synthetic-wrong");
    assert(!rejected.proof && !rejected.unclosedScratch && rejected.scratchRemoved);
    const auto accepted = runRecovery(std::string(base) + "/auth-right.db", "synthetic-right");
    assert(accepted.proof && accepted.proof->current() && !accepted.unclosedScratch &&
           accepted.scratchRemoved);
    assert(files(hot) == originalBeforeScratch);
    const auto emptyFile = std::string(base) + "/empty.db";
    std::ofstream(emptyFile, std::ios::binary).close();
    const auto emptyScratch = std::string(base) + "/empty-scratch.db";
    const auto noAuth = orot::storage::authenticateRecovery(
        emptyFile, [owner] { return owner->isLive(); }, "synthetic-any",
        {emptyScratch, [] { return true; }, [&] { return fs::remove(emptyScratch); }}, true);
    assert(!noAuth.proof && noAuth.scratchRemoved && fs::file_size(emptyFile) == 0);
    const auto encryptedEmpty = std::string(base) + "/encrypted-empty.db";
    auto nonzero = orot::storage::openEncrypted(
        encryptedEmpty, orot::storage::OpenMode::CreateAuthorized, "synthetic-right");
    assert(nonzero.usable());
    (void)orot::storage::execute(nonzero.handle, "VACUUM");
    assert(orot::closePhysical(nonzero.handle) == SQLITE_OK && fs::file_size(encryptedEmpty) > 0);
    const auto verifyEmpty = [&](const std::string &scratch, const char *key) {
        return orot::storage::authenticateRecovery(
            encryptedEmpty, [owner] { return owner->isLive(); }, key,
            {scratch, [] { return true; }, [&] { return fs::remove(scratch); }}, true);
    };
    const auto authenticatedEmpty =
        verifyEmpty(std::string(base) + "/empty-right.db", "synthetic-right");
    assert(authenticatedEmpty.proof && authenticatedEmpty.scratchRemoved);
    const auto wrongEmpty = verifyEmpty(std::string(base) + "/empty-wrong.db", "synthetic-wrong");
    assert(!wrongEmpty.proof && wrongEmpty.scratchRemoved);
    std::puts("stock authentication receipt: wrong/empty key proof rejected; right key accepted; "
              "scratch removed");
    const auto beforeWrongWritableOpen = files(hot);
    probe(hot, "synthetic-wrong", SQLITE_OPEN_READWRITE, false);
    const auto afterWrongWritableOpen = files(hot);
    assert(!original.current());
    std::printf("wrong-key writable hot-journal unchanged=%d\n",
                beforeWrongWritableOpen == afterWrongWritableOpen);
    // Deliberately no acceptance claim: unsafe recovery/sidecars are evidence
    // that a stock public API call cannot replace the old private probe as-is.
#if defined(OROT_SYNTHETIC_NO_CLONE)
    assert(syntheticCloneRequests > 0);
    std::printf(
        "PASS actual exclusive byte-copy recovery after %d synthetic unsupported clone responses\n",
        syntheticCloneRequests);
#endif
    return 0;
}
