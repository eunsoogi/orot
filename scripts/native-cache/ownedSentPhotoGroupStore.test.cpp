#include "OwnedSentPhotoGroupStore.h"
#include "OwnedSentPhotoTransaction.h"

#include <cassert>
#include <filesystem>
#include <iostream>

using namespace orot::photo;

namespace {

const GroupIntent group{
    "photo-reply:00000000000000000000000000000001",
    "synthetic-session",
    std::string(64, 'a'),
    "00000000-0000-4000-8000-000000000001",
    7,
    4,
    2000,
    {"00000000-0000-4000-8000-000000000021", "00000000-0000-4000-8000-000000000020"}};

const GroupIntent otherGroup{
    "photo-reply:00000000000000000000000000000003",
    "other-synthetic-session",
    std::string(64, 'b'),
    "00000000-0000-4000-8000-000000000003",
    7,
    4,
    2000,
    {"00000000-0000-4000-8000-000000000030", "00000000-0000-4000-8000-000000000031"}};

bool exec(sqlite3 *db, const char *sql) {
    return sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK;
}

class Database {
  public:
    explicit Database(const std::filesystem::path &file) {
        assert(sqlite3_open(file.c_str(), &db) == SQLITE_OK);
        constexpr auto key = std::string_view("generated-group-fixture");
        assert(sqlite3_key(db, key.data(), static_cast<int>(key.size())) == SQLITE_OK);
    }
    ~Database() { assert(sqlite3_close(db) == SQLITE_OK); }
    Database(const Database &) = delete;
    Database &operator=(const Database &) = delete;

    TransactionResult transaction(const Write &body) {
        return withOwnedSentPhotoTransaction(
            owner, [&](const UseLockedHandle &visit) { visit(db, owner); }, [&] { return live; },
            body,
            [&](const Finalize &finish) {
                if (live)
                    (void)finish();
            },
            [] { assert(false && "Unexpected uncertain test connection"); });
    }

    std::optional<GroupIntent> read(std::string_view reply, std::string_view enrollment) {
        assert(exec(db, "BEGIN IMMEDIATE"));
        auto result = GroupStore(db).committed(reply, enrollment);
        assert(exec(db, "ROLLBACK"));
        return result;
    }

    sqlite3 *db = nullptr;
    bool live = true;

  private:
    Primary owner = std::make_shared<PrimaryEpoch>();
};

void seed(Database &db) {
    assert(exec(db.db, R"sql(
      CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version, generation, hidden);
      CREATE TABLE conversation_artifact_generation (singleton INTEGER PRIMARY KEY, generation);
      CREATE TABLE conversation_artifact_removed_sessions (id TEXT PRIMARY KEY);
      CREATE TABLE conversation_invalid_parents (id TEXT PRIMARY KEY);
      CREATE TABLE conversation_deleted_artifacts (id TEXT PRIMARY KEY);
      CREATE TABLE conversation_direct_photo_replies (id TEXT PRIMARY KEY, session_id, reply_text);
      INSERT INTO conversation_artifact_sessions VALUES
        ('synthetic-session', 7, 4, 0), ('other-synthetic-session', 7, 4, 0);
      INSERT INTO conversation_artifact_generation VALUES (1, 4);
      INSERT INTO conversation_direct_photo_replies VALUES
        ('photo-reply:00000000000000000000000000000001', 'synthetic-session', 'Generated caption'),
        ('photo-reply:00000000000000000000000000000002', 'synthetic-session', 'Earlier caption only'),
        ('photo-reply:00000000000000000000000000000003', 'other-synthetic-session', 'Other caption');
    )sql"));
    assert(db.transaction([](sqlite3 *handle) { return GroupStore(handle).installSchema(); }) ==
           TransactionResult::committed);
}

void test(const std::filesystem::path &file, const char *mutation, bool cleanup = false) {
    assert(!std::filesystem::exists(file));
    {
        Database first(file);
        seed(first);
        const GroupStore store(first.db);
        // Keep another independently owned group present throughout deletion and cleanup.
        assert(first.transaction([&](sqlite3 *) { return store.reserve(otherGroup, 1000); }) ==
               TransactionResult::committed);
        assert(first.transaction([&](sqlite3 *) { return store.claim(otherGroup, 1001); }) ==
               TransactionResult::committed);
        assert(first.transaction([&](sqlite3 *) { return store.adopt(otherGroup, 1002); }) ==
               TransactionResult::committed);
        auto wrongSession = group;
        wrongSession.version = 6;
        assert(first.transaction([&](sqlite3 *) { return store.reserve(wrongSession, 1000); }) ==
               TransactionResult::denied);
        auto duplicate = group;
        duplicate.files[1] = duplicate.files[0];
        assert(first.transaction([&](sqlite3 *) { return store.reserve(duplicate, 1000); }) ==
               TransactionResult::denied);
        assert(first.transaction([&](sqlite3 *) { return store.reserve(group, 1000); }) ==
               TransactionResult::committed);
        assert(!first.read(group.reply, group.enrollment));
        auto reversed = group;
        std::swap(reversed.files[0], reversed.files[1]);
        assert(first.transaction([&](sqlite3 *) { return store.claim(reversed, 1001); }) ==
               TransactionResult::denied);
        assert(first.transaction([&](sqlite3 *) { return store.claim(group, 1001); }) ==
               TransactionResult::committed);
        assert(first.transaction([&](sqlite3 *) { return store.claim(group, 1002); }) ==
               TransactionResult::denied);
        assert(!first.read(group.reply, group.enrollment));
        assert(first.transaction([&](sqlite3 *) {
            assert(store.adopt(group, 1002));
            first.live = false;
            return true;
        }) == TransactionResult::denied);
    }
    {
        Database reopened(file);
        const GroupStore store(reopened.db);
        assert(!reopened.read(group.reply, group.enrollment));
        assert(reopened.transaction([&](sqlite3 *) { return store.adopt(group, 1002); }) ==
               TransactionResult::committed);
    }
    {
        Database reopened(file);
        assert(reopened.read(group.reply, group.enrollment) == group);
        assert(!reopened.read(group.reply, otherGroup.enrollment));
        assert(!reopened.read(otherGroup.reply, group.enrollment));
        assert(!reopened.read("photo-reply:00000000000000000000000000000002", group.enrollment));
        if (mutation)
            assert(exec(reopened.db, mutation));
        else
            assert(reopened.transaction([&](sqlite3 *db) {
                return GroupStore(db).retirePending(1002, group.enrollment);
            }) == TransactionResult::committed);
    }
    {
        Database reopened(file);
        assert(!reopened.read(group.reply, group.enrollment));
        if (cleanup) {
            for (auto file = group.files.rbegin(); file != group.files.rend(); ++file) {
                assert(reopened.transaction([&](sqlite3 *db) {
                    const GroupStore store(db);
                    return store.nextCleanup() == *file && store.confirmCleanup(*file) &&
                           store.finishCleanup(*file);
                }) == TransactionResult::committed);
            }
            assert(reopened.transaction([](sqlite3 *db) {
                return !GroupStore(db).nextCleanup();
            }) == TransactionResult::committed);
        }
        assert(reopened.read(otherGroup.reply, otherGroup.enrollment) == otherGroup);
        assert(!reopened.read(otherGroup.reply, group.enrollment));
        // The photo store must not backfill or rewrite caption-only replies.
        sqlite3_stmt *caption = nullptr;
        assert(sqlite3_prepare_v2(reopened.db,
                                  "SELECT reply_text FROM conversation_direct_photo_replies "
                                  "WHERE id='photo-reply:00000000000000000000000000000002'",
                                  -1, &caption, nullptr) == SQLITE_OK);
        assert(sqlite3_step(caption) == SQLITE_ROW);
        assert(std::string_view(reinterpret_cast<const char *>(sqlite3_column_text(caption, 0))) ==
               "Earlier caption only");
        assert(sqlite3_finalize(caption) == SQLITE_OK);
    }
}

void testReserveClaimed(const std::filesystem::path &file) {
    {
        Database db(file);
        seed(db);
        const GroupStore store(db.db);
        assert(db.transaction([&](sqlite3 *) {
            assert(store.reserve(group, 1000, /*claimImmediately=*/true));
            assert(store.ownsClaimed(group));
            db.live = false; // Captured custody was retired before finalization.
            return true;
        }) == TransactionResult::denied);
    }
    {
        Database db(file);
        const GroupStore store(db.db);
        assert(db.transaction([&](sqlite3 *) {
            assert(!store.ownsClaimed(group));
            return store.reserve(group, 1001, /*claimImmediately=*/true);
        }) == TransactionResult::committed);
        assert(!db.read(group.reply, group.enrollment)); // A claim does not expose media.
    }
    {
        Database db(file);
        const GroupStore store(db.db);
        auto wrong = group;
        std::swap(wrong.files[0], wrong.files[1]);
        assert(db.transaction([&](sqlite3 *) {
            assert(store.ownsClaimed(group));
            assert(!store.ownsClaimed(wrong));
            assert(!store.claim(group, 1002));
            assert(!store.reserve(group, 1002, /*claimImmediately=*/true));
            assert(!store.adopt(wrong, 1002));
            return store.adopt(group, 1002);
        }) == TransactionResult::committed);
        assert(db.read(group.reply, group.enrollment) == group);
    }
}

} // namespace

int main(int argc, char **argv) {
    assert(argc == 2);
    const auto folder = std::filesystem::path(argv[1]);
    testReserveClaimed(folder / "claimed-before-tags.sqlite");
    test(folder / "deleted.sqlite",
         "DELETE FROM conversation_direct_photo_replies WHERE "
         "id='photo-reply:00000000000000000000000000000001'",
         true);
    test(folder / "missing-member.sqlite",
         "DELETE FROM conversation_sent_photo_group_members WHERE position=1 AND "
         "reply='photo-reply:00000000000000000000000000000001'");
    test(folder / "retired-session.sqlite",
         "UPDATE conversation_artifact_sessions SET version=8 WHERE id='synthetic-session'");
    test(folder / "revoked.sqlite", nullptr, true);
    std::cout << "PASS: five generated SQLCipher photo groups reopened with exact order, denial "
                 "and cleanup\n";
}
