// Installed SQLCipher amalgamation: per-process reuse of the passphrase key derivation.
// Only synthetic databases in a temporary folder are used.
#include <sqlite3.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern void orot_sqlcipher_forget_derived_keys(void);
extern sqlite3_uint64 orot_sqlcipher_passphrase_derivations(void);
// SQLCipher's own accessor; used only to learn which bytes must never appear in output.
extern void sqlcipherCodecGetKey(sqlite3 *, int, void **, int *);
extern void sqlcipher_free(void *, sqlite3_uint64);

static const char *folder;
static int failures = 0;

#define CHECK(condition, message)                                                                  \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            fprintf(stderr, "FAIL %s:%d %s\n", __FILE__, __LINE__, message);                       \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

static void random_key(char out[65]) {
    unsigned char bytes[32];
    sqlite3_randomness(sizeof bytes, bytes);
    for (size_t i = 0; i < sizeof bytes; i++)
        snprintf(out + i * 2, 3, "%02x", bytes[i]);
}

static void file_path(char *out, size_t size, const char *name) {
    snprintf(out, size, "%s/%s", folder, name);
}

static sqlite3 *open_keyed(const char *path, const char *key, int flags) {
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(path, &db, flags | SQLITE_OPEN_FULLMUTEX, NULL) != SQLITE_OK) {
        sqlite3_close_v2(db);
        return NULL;
    }
    sqlite3_key_v2(db, "main", key, (int)strlen(key));
    return db;
}

static void create_database(const char *path, const char *key, int rows) {
    remove(path);
    sqlite3 *db = open_keyed(path, key, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
    char sql[256];
    snprintf(sql, sizeof sql,
             "CREATE TABLE t(v); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n "
             "WHERE i < %d) INSERT INTO t SELECT i FROM n;",
             rows);
    int rc = db ? sqlite3_exec(db, sql, NULL, NULL, NULL) : SQLITE_CANTOPEN;
    CHECK(rc == SQLITE_OK, "synthetic database created");
    sqlite3_close_v2(db);
}

// Returns the row count, or -SQLite error code when the read is refused.
static int read_count(const char *path, const char *key) {
    sqlite3 *db = open_keyed(path, key, SQLITE_OPEN_READONLY);
    sqlite3_stmt *statement = NULL;
    if (!db)
        return -SQLITE_CANTOPEN;
    int rc = sqlite3_prepare_v2(db, "SELECT count(*) FROM t", -1, &statement, NULL);
    int result = -rc;
    if (rc == SQLITE_OK && sqlite3_step(statement) == SQLITE_ROW)
        result = sqlite3_column_int(statement, 0);
    sqlite3_finalize(statement);
    sqlite3_close_v2(db);
    return result;
}

static int copy_file(const char *from, const char *to) {
    FILE *in = fopen(from, "rb"), *out = fopen(to, "wb");
    char buffer[8192];
    size_t n;
    if (!in || !out)
        return 0;
    while ((n = fread(buffer, 1, sizeof buffer, in)) > 0)
        fwrite(buffer, 1, n, out);
    fclose(in);
    return fclose(out) == 0;
}

static int read_file(const char *path, unsigned char **data, long *size) {
    FILE *in = fopen(path, "rb");
    if (!in)
        return 0;
    fseek(in, 0, SEEK_END);
    *size = ftell(in);
    fseek(in, 0, SEEK_SET);
    *data = malloc((size_t)*size + 1);
    int ok = *data && fread(*data, 1, (size_t)*size, in) == (size_t)*size;
    fclose(in);
    return ok;
}

static int contains(const unsigned char *haystack, long size, const char *needle, size_t length) {
    for (long i = 0; i + (long)length <= size; i++)
        if (memcmp(haystack + i, needle, length) == 0)
            return 1;
    return 0;
}

static sqlite3_uint64 derivations(void) { return orot_sqlcipher_passphrase_derivations(); }

static void later_connections_do_not_derive(void) {
    char path[1024], key[65];
    file_path(path, sizeof path, "later.db");
    random_key(key);
    create_database(path, key, 20);
    orot_sqlcipher_forget_derived_keys();
    sqlite3_uint64 start = derivations();
    CHECK(read_count(path, key) == 20, "first connection reads");
    CHECK(derivations() == start + 1, "first connection derives once");
    for (int i = 0; i < 5; i++)
        CHECK(read_count(path, key) == 20, "later connection reads");
    CHECK(derivations() == start + 1, "later connections perform no derivation");
    sqlite3 *writer = open_keyed(path, key, SQLITE_OPEN_READWRITE);
    CHECK(writer && sqlite3_exec(writer, "INSERT INTO t VALUES(21)", NULL, NULL, NULL) == SQLITE_OK,
          "writer connection reuses the derivation and writes");
    sqlite3_close_v2(writer);
    CHECK(read_count(path, key) == 21, "write visible");
    CHECK(derivations() == start + 1, "writer performs no derivation");
}

static void wrong_key_and_other_salt_are_rejected(void) {
    char path[1024], other[1024], key[65], wrong[65];
    file_path(path, sizeof path, "wrong.db");
    file_path(other, sizeof other, "other-salt.db");
    random_key(key);
    random_key(wrong);
    create_database(path, key, 3);
    orot_sqlcipher_forget_derived_keys();
    CHECK(read_count(path, key) == 3, "right key opens");
    CHECK(read_count(path, wrong) == -SQLITE_NOTADB, "wrong key refused");
    CHECK(read_count(path, wrong) == -SQLITE_NOTADB, "wrong key refused again");
    sqlite3_uint64 before = derivations();
    CHECK(read_count(path, key) == 3, "right key still opens after a refusal");
    CHECK(derivations() == before, "a refusal does not evict the right derivation");

    // Same key, another file and salt: derived separately, never reused across salts.
    create_database(other, key, 4);
    before = derivations();
    CHECK(read_count(other, key) == 4, "same key on another salt opens");
    CHECK(derivations() == before + 1, "another salt derives its own key");

    // Replace the first file with the other salt's bytes, as a different restore would.
    char staged[1024];
    file_path(staged, sizeof staged, "staged.db");
    CHECK(copy_file(other, staged) && rename(staged, path) == 0, "file replaced");
    before = derivations();
    CHECK(read_count(path, key) == 4, "replacement opens with its own derivation");
    CHECK(derivations() == before + 1, "replaced file derives again");
    CHECK(read_count(path, wrong) == -SQLITE_NOTADB, "wrong key refused on replacement");
}

static void same_salt_replacement_derives_again(void) {
    char path[1024], backup[1024], key[65];
    file_path(path, sizeof path, "restore.db");
    file_path(backup, sizeof backup, "restore-copy.db");
    random_key(key);
    create_database(path, key, 6);
    CHECK(copy_file(path, backup), "backup copy");
    orot_sqlcipher_forget_derived_keys();
    CHECK(read_count(path, key) == 6, "original opens");
    sqlite3_uint64 before = derivations();
    CHECK(remove(path) == 0 && rename(backup, path) == 0, "same-salt file restored in place");
    CHECK(read_count(path, key) == 6, "restored file opens without conversion");
    CHECK(derivations() == before + 1, "a new file identity never reuses the earlier derivation");
}

static void forget_drops_every_derivation(void) {
    char path[1024], key[65];
    file_path(path, sizeof path, "forget.db");
    random_key(key);
    create_database(path, key, 2);
    CHECK(read_count(path, key) == 2, "opens");
    sqlite3_uint64 before = derivations();
    CHECK(read_count(path, key) == 2, "reuses");
    CHECK(derivations() == before, "reused before clear");
    orot_sqlcipher_forget_derived_keys();
    CHECK(read_count(path, key) == 2, "opens after clear");
    CHECK(derivations() == before + 1, "next open after a clear derives a new key");
}

static void file_and_settings_unchanged(void) {
    char path[1024], key[65];
    unsigned char *first = NULL, *second = NULL;
    long first_size = 0, second_size = 0;
    file_path(path, sizeof path, "format.db");
    random_key(key);
    create_database(path, key, 9);
    CHECK(read_file(path, &first, &first_size), "file read");
    orot_sqlcipher_forget_derived_keys();
    for (int i = 0; i < 3; i++)
        CHECK(read_count(path, key) == 9, "read-only opens");
    CHECK(read_file(path, &second, &second_size), "file read again");
    CHECK(first_size == second_size && memcmp(first, second, (size_t)first_size) == 0,
          "file bytes, salt and header unchanged");
    free(first);
    free(second);
}

static void derived_key_absent_from_log(void) {
    char path[1024], log[1024], key[65], sql[1200];
    file_path(path, sizeof path, "log.db");
    file_path(log, sizeof log, "sqlcipher.log");
    random_key(key);
    create_database(path, key, 1);
    orot_sqlcipher_forget_derived_keys();
    sqlite3 *db = open_keyed(path, key, SQLITE_OPEN_READONLY);
    snprintf(sql, sizeof sql,
             "PRAGMA cipher_log = '%s'; PRAGMA cipher_log_source = ANY; PRAGMA cipher_log_level = "
             "DEBUG;",
             log);
    CHECK(db && sqlite3_exec(db, sql, NULL, NULL, NULL) == SQLITE_OK, "verbose cipher log on");
    CHECK(sqlite3_exec(db, "SELECT count(*) FROM t", NULL, NULL, NULL) == SQLITE_OK, "read");
    for (int i = 0; i < 2; i++)
        CHECK(read_count(path, key) == 1, "memoized opens while logging");
    void *spec = NULL;
    int spec_size = 0;
    sqlcipherCodecGetKey(db, 0, &spec, &spec_size);
    sqlite3_exec(db, "PRAGMA cipher_log_level = NONE; PRAGMA cipher_log = off;", NULL, NULL, NULL);
    sqlite3_close_v2(db);
    CHECK(spec && spec_size > 2 + 64, "derived key known to the test");
    unsigned char *text = NULL;
    long size = 0;
    CHECK(read_file(log, &text, &size) && size > 0, "log written");
    // x'<encryption key hex><hmac key hex><salt hex>'
    CHECK(!contains(text, size, (const char *)spec + 2, 64), "derived encryption key not logged");
    CHECK(!contains(text, size, key, 64), "stored key not logged");
    if (spec)
        sqlcipher_free(spec, (sqlite3_uint64)spec_size);
    free(text);
}

struct concurrent_read {
    const char *path;
    const char *key;
    int result;
};

static void *concurrent_reader(void *value) {
    struct concurrent_read *read = value;
    read->result = read_count(read->path, read->key);
    return NULL;
}

static void concurrent_opens_share_one_entry(void) {
    char path[1024], key[65];
    file_path(path, sizeof path, "concurrent.db");
    random_key(key);
    create_database(path, key, 7);
    orot_sqlcipher_forget_derived_keys();
    pthread_t threads[6];
    struct concurrent_read reads[6];
    for (int i = 0; i < 6; i++) {
        reads[i] = (struct concurrent_read){path, key, 0};
        pthread_create(&threads[i], NULL, concurrent_reader, &reads[i]);
    }
    for (int i = 0; i < 6; i++) {
        pthread_join(threads[i], NULL);
        CHECK(reads[i].result == 7, "concurrent reader opens");
    }
    sqlite3_uint64 before = derivations();
    CHECK(read_count(path, key) == 7, "reader after the race");
    CHECK(derivations() == before, "the race leaves one reusable entry");
}

int main(int argc, char **argv) {
    if (argc != 2)
        return 2;
    folder = argv[1];
    later_connections_do_not_derive();
    wrong_key_and_other_salt_are_rejected();
    same_salt_replacement_derives_again();
    forget_drops_every_derivation();
    file_and_settings_unchanged();
    derived_key_absent_from_log();
    concurrent_opens_share_one_entry();
    if (failures) {
        fprintf(stderr, "derived key memo: %d failures\n", failures);
        return 1;
    }
    printf("derived key memo: 7 cases passed\n");
    return 0;
}
