#pragma once
#include "CanonicalStartupFile.h"
#include "CanonicalStartupSchema.h"

extern "C" int orot_sqlcipher_startup_probe(sqlite3 *database, int enabled);

namespace orot::startup {
// Shared with the pinned SQLCipher pager's probe disposition. A sidecar can
// be discovered before the pager has authenticated any main database page.
enum class ProbeDisposition : int { guarded = 1, authenticatedWal = 2 };

// Eligibility reads must never recover a hot rollback journal or create WAL
// sidecars. Those file sets stay on the ordinary startup path.
inline bool hasSidecars(const std::string &path) {
    return regularFile(path + "-journal") || regularFile(path + "-wal") ||
           regularFile(path + "-shm");
}

inline std::optional<FileIdentity> markerlessFileIdentity(const std::string &path) {
    const auto identity = regularFile(path);
    if (!identity)
        return std::nullopt;
#if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
    if (!OrotTestEnsureComplete(path))
        return std::nullopt;
#elif TARGET_OS_IOS
    NSURL *url = [NSURL fileURLWithPath:@(path.c_str())];
    id observed = nil;
    if (![url getResourceValue:&observed forKey:NSURLFileProtectionKey error:nullptr] ||
        ![observed isEqual:NSURLFileProtectionComplete])
        return std::nullopt;
#endif
    return regularFile(path) == identity ? identity : std::nullopt;
}

inline bool isOriginalMainFile(sqlite3 *database) {
    // The Unix VFS compares this open file against its current pathname.
    // Unknown VFS support is insufficient to identify an existing file.
    int moved = 1;
    return sqlite3_file_control(database, "main", SQLITE_FCNTL_HAS_MOVED, &moved) == SQLITE_OK &&
           moved == 0;
}

enum class Catalog { unreadable, empty, populated };

inline Catalog readCatalog(sqlite3 *database) {
    sqlite3_stmt *statement = nullptr;
    Catalog catalog = Catalog::unreadable;
    if (sqlite3_prepare_v2(database, "SELECT count(*) FROM main.sqlite_schema", -1, &statement,
                           nullptr) == SQLITE_OK &&
        sqlite3_step(statement) == SQLITE_ROW) {
        const bool hasSchema = sqlite3_column_int64(statement, 0) > 0;
        if (sqlite3_step(statement) == SQLITE_DONE)
            catalog = hasSchema ? Catalog::populated : Catalog::empty;
    }
    sqlite3_finalize(statement);
    return catalog;
}

inline bool hasCurrentSettings(sqlite3 *database) {
    // Reading the protected Settings schema does not grant provider consent.
    // Versions 20 to 23 share the Settings schema. Version 21 also owns visit preparation,
    // version 22 adds the meal tables, and version 23 only changes the shape of one of them.
    // Keep this list in step with CURRENT_SCHEMA_VERSION.
    // An empty Settings table is valid. Existing rows must be readable.
    return orot::readTrue(
        database, "SELECT ((SELECT user_version FROM pragma_user_version)=20 OR "
                  "((SELECT user_version FROM pragma_user_version) IN (21,22,23) AND "
                  "EXISTS(SELECT 1 FROM main.sqlite_schema WHERE type='table' "
                  "AND name='visit_preparations') AND "
                  "((SELECT user_version FROM pragma_user_version)=21 OR "
                  "(SELECT count(*) FROM main.sqlite_schema WHERE type='table' AND name IN "
                  "('meal_entries','meal_photos','meal_photo_exclusions','custom_foods'))=4))) AND "
                  "(SELECT count(*) FROM main.sqlite_schema WHERE "
                  "(type='table' AND name IN ('settings_inference_grants',"
                  "'settings_joint_activation_receipts')) OR "
                  "(type='index' AND name='settings_inference_active_slot' "
                  "AND tbl_name='settings_inference_grants'))=3 AND "
                  "NOT EXISTS(SELECT 1 FROM main.settings_joint_activation_receipts "
                  "WHERE activation_id IS NULL OR typeof(activation_id)<>'text') AND "
                  "NOT EXISTS(SELECT 1 FROM main.settings_inference_grants "
                  "WHERE activation_id IS NULL OR slot IS NULL OR domain IS NULL "
                  "OR state IS NULL OR state NOT IN ('active','pending') "
                  "OR CASE WHEN json_valid(grant_json) "
                  "THEN json_type(grant_json)<>'object' ELSE 1 END)");
}
} // namespace orot::startup
