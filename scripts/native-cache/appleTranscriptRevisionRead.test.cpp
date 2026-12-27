#include <sqlite3.h>
#include "../../apps/mobile/ios/OrotMobile/AppleTranscriptRevisionRead.h"
#include "../../apps/mobile/ios/OrotMobile/AppleTranscriptProtectionEpoch.h"
#include <cassert>
#include <string>
#include <vector>

using namespace orot::apple_transcript;

int main() {
    ProtectionEpoch protection;
    const auto denied = protection.load();
    assert(!(denied & 1) && !protection.observe(denied, [] {}));
    protection.set(true);
    const auto firstProtection = protection.load();
    int oldRetirements = 0;
    auto firstOperation = protection.observe(firstProtection, [&] {
        // Sticky denial precedes enqueue and callbacks may check the clock.
        assert(!(protection.load() & 1));
        assert(!protection.observe(firstProtection, [] {}));
        ++oldRetirements;
    });
    assert(firstOperation && oldRetirements == 0);
    protection.set(true);
    assert(protection.load() == firstProtection);
    protection.set(false);
    protection.set(false);
    assert(oldRetirements == 1);
    protection.set(true);
    assert(protection.load() != firstProtection);
    assert(!protection.observe(firstProtection, [] {}));
    int freshRetirements = 0;
    auto freshOperation = protection.observe(protection.load(), [&] { ++freshRetirements; });
    assert(freshOperation && !freshRetirements);
    protection.set(false);
    assert(freshRetirements == 1 && oldRetirements == 1);

    PagePermits empty;
    assert(empty.didRead(0, 0) && empty.done);
    assert(!empty.authorize(0, PageUse::first, "page 0") && !empty.didRead(1, 0));
    PagePermits pages;
    assert(!pages.didRead(1, 1) && !pages.authorize(0, PageUse::first, "page 0"));
    assert(pages.didRead(0, pageWidth + 1) && !pages.done);
    assert(pages.authorize(0, PageUse::first, "page 0") && pages.authorize(0, PageUse::check, ""));
    assert(!pages.authorize(0, PageUse::first, "page 0") &&
           !pages.authorize(1, PageUse::first, "page 1"));
    assert(pages.didRead(1, 1) && pages.done);
    assert(!pages.didRead(2, 0) && !pages.authorize(2, PageUse::first, "page 2"));
    assert(pages.authorize(1, PageUse::first, "page 1") &&
           !pages.authorize(1, PageUse::first, "page 1"));

    // A full page without a lookahead row is terminal. Neither replaying it
    // nor requesting the next page may issue another permit, before or after consumption.
    PagePermits fullTerminal;
    assert(fullTerminal.didRead(0, pageWidth) && fullTerminal.done);
    assert(!fullTerminal.didRead(0, pageWidth) && !fullTerminal.didRead(1, 1));
    assert(!fullTerminal.authorize(0, PageUse::check, "") &&
           !fullTerminal.authorize(1, PageUse::first, "page 1"));
    assert(fullTerminal.authorize(0, PageUse::first, "page 0") &&
           fullTerminal.authorize(0, PageUse::check, ""));
    assert(!fullTerminal.didRead(1, 1) && !fullTerminal.authorize(0, PageUse::first, "page 0") &&
           !fullTerminal.authorize(1, PageUse::first, "page 1"));

    // After a cut reply the same page may be sent once more with the same content.
    // Nothing else is admitted: other content, another page or a third request.
    PagePermits cut;
    assert(cut.didRead(0, pageWidth + 1) && !cut.authorize(0, PageUse::again, "one"));
    assert(!cut.authorize(0, PageUse::first, "") && cut.authorize(0, PageUse::first, "one"));
    assert(cut.didRead(1, 1) && !cut.authorize(1, PageUse::again, "one"));
    assert(!cut.authorize(0, PageUse::again, "other") && !cut.authorize(0, PageUse::again, ""));
    assert(cut.authorize(0, PageUse::again, "one") && cut.authorize(0, PageUse::check, ""));
    assert(!cut.authorize(0, PageUse::again, "one") && !cut.authorize(0, PageUse::first, "one"));
    // The result of a lookup makes another request, which follows the same rule.
    assert(!cut.authorize(0, PageUse::continuation, "one"));
    assert(cut.authorize(0, PageUse::continuation, "read"));
    assert(!cut.authorize(0, PageUse::continuation, "read"));
    assert(!cut.authorize(0, PageUse::again, "one") && cut.authorize(0, PageUse::again, "read"));
    assert(!cut.authorize(0, PageUse::again, "read"));
    // The next page ends every repeat of the page before it.
    PagePermits next;
    assert(next.didRead(0, pageWidth + 1) && next.authorize(0, PageUse::first, "one"));
    assert(next.didRead(1, 1) && next.authorize(1, PageUse::first, "two"));
    assert(!next.authorize(0, PageUse::again, "one") && next.authorize(1, PageUse::again, "two"));

    sqlite3 *database = nullptr;
    assert(sqlite3_open(":memory:", &database) == SQLITE_OK);
    const auto execute = [&](const char *sql) {
        assert(sqlite3_exec(database, sql, nullptr, nullptr, nullptr) == SQLITE_OK);
    };
    execute(
        "CREATE TABLE source_records(id TEXT PRIMARY KEY, payload_json TEXT);"
        "CREATE TABLE transcript_segments(id TEXT PRIMARY KEY, payload_json TEXT);"
        "INSERT INTO source_records VALUES ('selected','{\"sourceKind\":\"audio_recording\"}');"
        "INSERT INTO source_records VALUES ('elsewhere','{\"sourceKind\":\"audio_recording\"}');"
        "WITH RECURSIVE seq(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM seq WHERE n<8) "
        "INSERT INTO transcript_segments SELECT 'r1-'||n,json_object("
        "'recordingSourceId','selected','transcriptId','synthetic-'||n,"
        "'segmentOrdinal',n,'revision',1,'text','initial-'||n) FROM seq;"
        "INSERT INTO transcript_segments VALUES ('adjacent',json_object("
        "'recordingSourceId','elsewhere','transcriptId','synthetic-0',"
        "'segmentOrdinal',0,'revision',5,'text','other recording'));");
    const auto snapshot = [&] {
        std::vector<std::string> rows;
        assert(sourceRows(database, "selected", [&](std::string_view row) {
            rows.emplace_back(row);
            return true;
        }));
        return rows;
    };
    const auto original = snapshot();
    assert(original.size() == 10);
    execute(
        "UPDATE transcript_segments SET payload_json=json_set(payload_json,'$.text','different') "
        "WHERE id='adjacent'");
    assert(snapshot() == original);
    execute("INSERT INTO transcript_segments SELECT 'r2-0',json_set(payload_json,"
            "'$.revision',2,'$.text','corrected') FROM transcript_segments WHERE id='r1-0'");
    assert(snapshot() != original);
    std::vector<std::string> first;
    assert(pageRows(database, "selected", 0, [&](std::string_view row) {
        first.emplace_back(row);
        return true;
    }));
    assert(first.size() == 9 && first.front().find("corrected") != std::string::npos);
    std::vector<std::string> tail;
    assert(pageRows(database, "selected", 8, [&](std::string_view row) {
        tail.emplace_back(row);
        return true;
    }));
    assert(tail.size() == 1 && tail.front().find("initial-8") != std::string::npos);
    execute("CREATE TABLE source_deletion_tombstones(source_id TEXT);"
            "INSERT INTO source_deletion_tombstones VALUES ('selected')");
    assert(!sourceRows(database, "selected", [](std::string_view) {
        assert(false);
        return true;
    }));
    assert(sqlite3_close(database) == SQLITE_OK);
}
