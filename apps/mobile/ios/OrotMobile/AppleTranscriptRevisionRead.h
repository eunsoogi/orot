#pragma once
#include <cstdint>
#include <string>
#include <string_view>

namespace orot::apple_transcript {
constexpr int64_t pageWidth = 8;

// The values match AppleTranscriptPageTurn.Use, which reads the kind of a request.
enum class PageUse : long { first, continuation, again, check };

// A lookahead row is not an issued segment. Empty reads terminate paging
// without minting a new model permit. A page gets one first request. The request
// that was sent last may be sent once more with the same content, never a third time.
struct PagePermits {
    int64_t issued = 0;
    int64_t consumed = 0;
    bool done = false;
    // The digest of the last request, and whether it was already sent again.
    std::string sent;
    bool repeated = false;

    bool canRead(int64_t page) const { return !done && page == issued; }

    bool didRead(int64_t page, int64_t count) {
        if (!canRead(page) || count < 0 || count > pageWidth + 1)
            return false;
        done = count <= pageWidth;
        if (count)
            ++issued;
        return true;
    }

    bool modelAllowed(int64_t page, PageUse use, std::string_view content) const {
        if (page < 0 || page >= issued)
            return false;
        const bool last = page == consumed - 1;
        switch (use) {
        case PageUse::first:
            return page == consumed && !content.empty();
        case PageUse::continuation:
            return page < consumed && !content.empty() && !(last && content == sent);
        case PageUse::again:
            return last && !repeated && !content.empty() && content == sent;
        case PageUse::check:
            return page < consumed;
        }
        return false;
    }

    bool authorize(int64_t page, PageUse use, std::string_view content) {
        if (!modelAllowed(page, use, content))
            return false;
        if (use == PageUse::first)
            ++consumed;
        if (use == PageUse::again)
            repeated = true;
        else if (use != PageUse::check && page == consumed - 1) {
            sent = content;
            repeated = false;
        }
        return true;
    }
};

struct Statement {
    sqlite3_stmt *raw = nullptr;
    ~Statement() { sqlite3_finalize(raw); }
};

// The caller holds the original connection's native fence. Each operation
// binds values to fixed SQL and discards private row bytes after use.
template <typename Row>
bool read(sqlite3 *db, const char *sql, std::string_view source, int64_t offset, Row row) {
    Statement statement;
    if (sqlite3_prepare_v2(db, sql, -1, &statement.raw, nullptr) != SQLITE_OK ||
        (!source.empty() && sqlite3_bind_text64(statement.raw, 1, source.data(), source.size(),
                                                SQLITE_TRANSIENT, SQLITE_UTF8) != SQLITE_OK) ||
        (offset >= 0 && sqlite3_bind_int64(statement.raw, 2, offset) != SQLITE_OK))
        return false;
    int status;
    while ((status = sqlite3_step(statement.raw)) == SQLITE_ROW) {
        const auto *bytes = sqlite3_column_text(statement.raw, 0);
        const auto size = sqlite3_column_bytes(statement.raw, 0);
        if (!bytes || size <= 0 || size > 2000000 ||
            !row(std::string_view(reinterpret_cast<const char *>(bytes), size)))
            return false;
    }
    return status == SQLITE_DONE;
}

template <typename Row> bool sourceRows(sqlite3 *db, std::string_view source, Row row) {
    bool tombstoned = false;
    if (source.empty() ||
        !read(db,
              "SELECT name FROM main.sqlite_schema WHERE type='table' "
              "AND name IN ('source_deletion_tombstones','agent_memory_removed_sources')",
              {}, -1,
              [&](std::string_view name) {
                  const auto sql = name == "source_deletion_tombstones"
                                       ? "SELECT source_id FROM source_deletion_tombstones WHERE "
                                         "source_id=? LIMIT 1"
                                       : "SELECT source_id FROM agent_memory_removed_sources WHERE "
                                         "source_id=? LIMIT 1";
                  return read(db, sql, source, -1, [&](std::string_view) {
                      tombstoned = true;
                      return true;
                  });
              }) ||
        tombstoned)
        return false;

    bool found = false;
    return read(db,
                "SELECT payload_json FROM source_records WHERE id=? "
                "AND json_extract(payload_json,'$.sourceKind')='audio_recording'",
                source, -1,
                [&](std::string_view payload) {
                    found = true;
                    return row(payload);
                }) &&
           found &&
           read(db,
                "SELECT payload_json FROM transcript_segments WHERE "
                "json_extract(payload_json,'$.recordingSourceId')=? ORDER BY id",
                source, -1, row);
}

template <typename Row>
bool pageRows(sqlite3 *db, std::string_view source, int64_t offset, Row row) {
    return read(db,
                "SELECT candidate.payload_json FROM transcript_segments candidate "
                "WHERE json_extract(candidate.payload_json,'$.recordingSourceId')=?1 "
                "AND NOT EXISTS (SELECT 1 FROM transcript_segments newer WHERE "
                "json_extract(newer.payload_json,'$.recordingSourceId')=?1 AND "
                "json_extract(newer.payload_json,'$.transcriptId')="
                "json_extract(candidate.payload_json,'$.transcriptId') AND "
                "json_extract(newer.payload_json,'$.revision')>"
                "json_extract(candidate.payload_json,'$.revision')) "
                "ORDER BY json_extract(candidate.payload_json,'$.segmentOrdinal'),candidate.id "
                "LIMIT 9 OFFSET ?2",
                source, offset, row);
}
} // namespace orot::apple_transcript
