#pragma once

#include "../../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher/sqlite3.h"

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace orot::photo {

// All SQL below runs on an injected native canonical fence. The only media
// values in the backup-eligible primary are opaque addresses and order.
struct GroupIntent {
    std::string reply, session, enrollment, writer;
    std::int64_t version, generation, expires;
    std::vector<std::string> files;
    bool operator==(const GroupIntent &) const = default;
};

class GroupStore final {
public:
    explicit GroupStore(sqlite3 *connection) : db_(connection) {}

    bool installSchema() const {
        return transaction() && sqlite3_exec(db_, R"sql(
          CREATE TABLE IF NOT EXISTS conversation_sent_photo_groups (
            reply TEXT PRIMARY KEY NOT NULL, session TEXT NOT NULL,
            version INTEGER NOT NULL, generation INTEGER NOT NULL,
            enrollment TEXT NOT NULL, writer TEXT NOT NULL, expires INTEGER NOT NULL,
            member_count INTEGER NOT NULL CHECK (member_count BETWEEN 1 AND 3),
            state TEXT NOT NULL CHECK (state IN ('reserved','claimed','committed','retired'))
          );
          CREATE TABLE IF NOT EXISTS conversation_sent_photo_group_members (
            reply TEXT NOT NULL, position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2),
            file TEXT NOT NULL UNIQUE, cleaned INTEGER NOT NULL DEFAULT 0 CHECK (cleaned IN (0, 1)),
            PRIMARY KEY (reply, position)
          );
          CREATE TRIGGER IF NOT EXISTS conversation_sent_photo_group_reply_deleted
          AFTER DELETE ON conversation_direct_photo_replies BEGIN
            UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE reply = OLD.id;
          END;
          CREATE TRIGGER IF NOT EXISTS conversation_sent_photo_group_parent_invalidated
          AFTER INSERT ON conversation_invalid_parents BEGIN
            UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE reply = NEW.id;
          END;
        )sql", nullptr, nullptr, nullptr) == SQLITE_OK;
    }

    /// A false result must roll back the caller's transaction, including any
    /// prefix. No file writer can start until the complete reservation commits.
    bool reserve(const GroupIntent &intent, std::int64_t now) const {
        if (!transaction() || !valid(intent) ||
            now < 0 || intent.expires <= now || !owned(intent)) return false;
        Statement insert(db_, R"sql(
          INSERT INTO conversation_sent_photo_groups
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reserved')
        )sql");
        if (!insert.bind(1, intent.reply) || !insert.bind(2, intent.session) ||
            !insert.bind(3, intent.version) || !insert.bind(4, intent.generation) ||
            !insert.bind(5, intent.enrollment) || !insert.bind(6, intent.writer) ||
            !insert.bind(7, intent.expires) ||
            !insert.bind(8, static_cast<std::int64_t>(intent.files.size())) || !insert.done()) return false;
        std::int64_t position = 0;
        for (const auto &file : intent.files) {
            Statement member(db_, "INSERT INTO conversation_sent_photo_group_members (reply, position, file) VALUES (?, ?, ?)");
            if (!member.bind(1, intent.reply) || !member.bind(2, position++) ||
                !member.bind(3, file) || !member.done()) return false;
        }
        return lookup(intent.reply, intent.enrollment, "reserved") == intent;
    }

    bool claim(const GroupIntent &intent, std::int64_t now) const {
        return transition(intent, now, "reserved", "claimed");
    }

    bool adopt(const GroupIntent &intent, std::int64_t now) const {
        return transition(intent, now, "claimed", "committed");
    }

    bool ownsStaging(const GroupIntent &intent) const {
        return transaction() && owned(intent) &&
            (lookup(intent.reply, intent.enrollment, "reserved") == intent ||
             lookup(intent.reply, intent.enrollment, "claimed") == intent);
    }

    std::optional<GroupIntent> committed(std::string_view reply, std::string_view enrollment) const {
        if (!transaction()) return std::nullopt;
        auto intent = lookup(reply, enrollment, "committed");
        return intent && owned(*intent) ? intent : std::nullopt;
    }

    /// Retire one expired intent or one group from a proven revoked enrollment.
    /// and member addresses remain unavailable for reuse after cleanup.
    bool retirePending(std::int64_t now, std::string_view revoked = "!") const {
        if (!transaction() || now < 0) return false;
        Statement update(db_, R"sql(
          UPDATE conversation_sent_photo_groups SET state = 'retired'
          WHERE reply = (SELECT reply FROM conversation_sent_photo_groups
            WHERE (state IN ('reserved','claimed') AND expires <= ?)
              OR (state <> 'retired' AND enrollment = ?) ORDER BY expires, reply LIMIT 1)
        )sql");
        return update.bind(1, now) && update.bind(2, revoked) && update.done() && sqlite3_changes(db_) == 1;
    }

    std::optional<std::string> nextCleanup() const {
        if (!transaction()) return std::nullopt;
        Statement next(db_, R"sql(
          SELECT m.file FROM conversation_sent_photo_group_members m
          JOIN conversation_sent_photo_groups g ON g.reply = m.reply
          WHERE g.state = 'retired' AND m.cleaned = 0 ORDER BY m.file LIMIT 1
        )sql");
        if (next.step() != SQLITE_ROW) return std::nullopt;
        auto file = next.text(0);
        return uuid(file) && next.done() ? std::optional(std::move(file)) : std::nullopt;
    }

    bool confirmCleanup(std::string_view file) const {
        if (!transaction() || !uuid(file)) return false;
        Statement proof(db_, R"sql(
          SELECT m.file FROM conversation_sent_photo_group_members m
          JOIN conversation_sent_photo_groups g ON g.reply = m.reply
          WHERE g.state = 'retired' AND m.cleaned = 0 AND m.file = ?
        )sql");
        return proof.bind(1, file) && proof.step() == SQLITE_ROW && proof.done();
    }

    bool finishCleanup(std::string_view file) const {
        if (!confirmCleanup(file)) return false;
        Statement done(db_, "UPDATE conversation_sent_photo_group_members SET cleaned = 1 WHERE file = ?");
        return done.bind(1, file) && done.done() && sqlite3_changes(db_) == 1;
    }

private:
    class Statement {
    public:
        Statement(sqlite3 *db, const char *query) : statement_(nullptr) {
            if (sqlite3_prepare_v2(db, query, -1, &statement_, nullptr) != SQLITE_OK) statement_ = nullptr;
        }
        ~Statement() { sqlite3_finalize(statement_); }
        Statement(const Statement &) = delete;
        Statement &operator=(const Statement &) = delete;
        bool bind(int index, std::string_view value) {
            return statement_ && !value.empty() && value.size() <= 512 &&
                   value.find('\0') == std::string_view::npos &&
                   sqlite3_bind_text(statement_, index, value.data(), static_cast<int>(value.size()),
                                     SQLITE_TRANSIENT) == SQLITE_OK;
        }
        bool bind(int index, std::int64_t value) {
            return statement_ && sqlite3_bind_int64(statement_, index, value) == SQLITE_OK;
        }
        int step() { return statement_ ? sqlite3_step(statement_) : SQLITE_MISUSE; }
        bool done() { return step() == SQLITE_DONE; }
        std::string text(int index) const {
            const auto *bytes = sqlite3_column_text(statement_, index);
            const auto count = sqlite3_column_bytes(statement_, index);
            return bytes && count > 0 && count <= 512
                ? std::string(reinterpret_cast<const char *>(bytes), static_cast<std::size_t>(count))
                : std::string();
        }
        std::int64_t integer(int index) const {
            return sqlite3_column_type(statement_, index) == SQLITE_INTEGER
                ? sqlite3_column_int64(statement_, index) : -1;
        }
    private:
        sqlite3_stmt *statement_;
    };

    bool transaction() const { return db_ && !sqlite3_get_autocommit(db_); }

    static bool hex(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }
    static bool uuid(std::string_view value) {
        if (value.size() != 36) return false;
        for (std::size_t i = 0; i < value.size(); ++i) {
            const bool separator = i == 8 || i == 13 || i == 18 || i == 23;
            if (separator ? value[i] != '-' : !hex(value[i])) return false;
        }
        return true;
    }
    static bool valid(const GroupIntent &intent) {
        constexpr auto prefix = std::string_view("photo-reply:");
        return intent.reply.starts_with(prefix) && intent.reply.size() == prefix.size() + 32 &&
               std::all_of(intent.reply.begin() + prefix.size(), intent.reply.end(), hex) &&
               intent.enrollment.size() == 64 &&
               std::all_of(intent.enrollment.begin(), intent.enrollment.end(), hex) &&
               uuid(intent.writer) && intent.expires >= 0 &&
               !intent.files.empty() && intent.files.size() <= 3 &&
               std::all_of(intent.files.begin(), intent.files.end(), uuid);
    }

    bool owned(const GroupIntent &intent) const {
        Statement reply(db_, R"sql(
          SELECT p.id FROM conversation_direct_photo_replies p
          JOIN conversation_artifact_sessions s ON s.id = p.session_id
          JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
          WHERE p.id = ? AND s.id = ? AND s.version = ? AND s.generation = ? AND s.hidden = 0
          AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
          AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = p.id)
          AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions m WHERE m.id = s.id)
        )sql");
        return intent.version >= 0 && intent.generation >= 0 &&
               reply.bind(1, intent.reply) && reply.bind(2, intent.session) &&
               reply.bind(3, intent.version) && reply.bind(4, intent.generation) &&
               reply.step() == SQLITE_ROW && reply.done();
    }

    std::optional<GroupIntent> lookup(std::string_view reply, std::string_view enrollment,
                                      std::string_view state) const {
        if (!db_) return std::nullopt;
        Statement load(db_, R"sql(
          SELECT session, version, generation, writer, expires, member_count, position, file
          FROM conversation_sent_photo_groups g
          JOIN conversation_sent_photo_group_members m ON m.reply = g.reply
          WHERE g.reply = ? AND g.enrollment = ? AND g.state = ? AND m.cleaned = 0 ORDER BY position
        )sql");
        if (!load.bind(1, reply) || !load.bind(2, enrollment) || !load.bind(3, state) ||
            load.step() != SQLITE_ROW) return std::nullopt;
        GroupIntent result{std::string(reply), load.text(0), std::string(enrollment), load.text(3),
                           load.integer(1), load.integer(2), load.integer(4), {}};
        const auto count = load.integer(5);
        if (count < 1 || count > 3) return std::nullopt;
        int status;
        do {
            const auto position = load.integer(6);
            const auto file = load.text(7);
            if (result.files.size() == 3 || position != static_cast<std::int64_t>(result.files.size()) ||
                file.empty() || file.find('\0') != std::string::npos) return std::nullopt;
            result.files.push_back(file);
            status = load.step();
        } while (status == SQLITE_ROW);
        return status == SQLITE_DONE && static_cast<std::int64_t>(result.files.size()) == count &&
            valid(result) ? std::optional(std::move(result)) : std::nullopt;
    }

    bool transition(const GroupIntent &intent, std::int64_t now, std::string_view from,
                    std::string_view to) const {
        if (!transaction() || now < 0 || intent.expires <= now || !owned(intent) ||
            lookup(intent.reply, intent.enrollment, from) != intent) return false;
        Statement update(db_, "UPDATE conversation_sent_photo_groups SET state = ? WHERE reply = ? AND state = ?");
        return update.bind(1, to) && update.bind(2, intent.reply) &&
               update.bind(3, from) && update.done() && sqlite3_changes(db_) == 1;
    }

    sqlite3 *db_;
};

} // namespace orot::photo
