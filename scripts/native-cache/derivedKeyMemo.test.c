// Installed SQLCipher amalgamation: per-process reuse of the passphrase key derivation.
// Only synthetic databases in a temporary folder are used.
#include "derivedKeyMemoSupport.h"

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

// A forget request drops a held derivation; read-only reuse never rewrites the file.
static void forget_and_file_unchanged(void) {
    char path[1024], key[65];
    unsigned char *first = NULL, *second = NULL;
    long first_size = 0, second_size = 0;
    file_path(path, sizeof path, "forget.db");
    random_key(key);
    create_database(path, key, 9);
    CHECK(read_file(path, &first, &first_size), "file read");
    CHECK(read_count(path, key) == 9, "opens");
    sqlite3_uint64 before = derivations();
    CHECK(read_count(path, key) == 9, "reuses");
    CHECK(derivations() == before, "reused before a clear");
    orot_sqlcipher_forget_derived_keys();
    CHECK(read_count(path, key) == 9, "opens after a clear");
    CHECK(derivations() == before + 1, "next open after a clear derives a new key");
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
    CHECK(!memmem(text, (size_t)size, (const char *)spec + 2, 64),
          "derived encryption key not logged");
    CHECK(!memmem(text, (size_t)size, key, 64), "stored key not logged");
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

static int count_on(sqlite3 *db) {
    sqlite3_stmt *statement = NULL;
    int result = -1;
    if (sqlite3_prepare_v2(db, "SELECT count(*) FROM t", -1, &statement, NULL) == SQLITE_OK &&
        sqlite3_step(statement) == SQLITE_ROW)
        result = sqlite3_column_int(statement, 0);
    sqlite3_finalize(statement);
    return result;
}

// #4065: the writer, one screen reader that stays open and repeated At a Glance
// reads share one derivation. Wrong-key attempts can push entries out of the
// memo, but never make an open connection derive again.
static void screen_reader_workload(void) {
    char path[1024], key[65], wrong[65];
    file_path(path, sizeof path, "screen-reader.db");
    random_key(key);
    create_database(path, key, 10);
    orot_sqlcipher_forget_derived_keys();
    sqlite3_uint64 start = derivations();
    sqlite3 *writer = open_keyed(path, key, SQLITE_OPEN_READWRITE);
    sqlite3 *screen = open_keyed(path, key, SQLITE_OPEN_READONLY);
    CHECK(count_on(writer) == 10 && count_on(screen) == 10, "writer and screen reader read");
    for (int i = 0; i < 20; i++)
        CHECK(read_count(path, key) == 10, "overview reader reads");
    CHECK(derivations() == start + 1, "writer, screen reader and overview reads derive once");
    for (int i = 0; i < 4; i++) {
        random_key(wrong);
        CHECK(read_count(path, wrong) == -SQLITE_NOTADB, "wrong key refused");
    }
    sqlite3_uint64 pressured = derivations();
    CHECK(sqlite3_exec(writer, "INSERT INTO t VALUES(11)", NULL, NULL, NULL) == SQLITE_OK,
          "open writer still writes");
    CHECK(count_on(screen) == 11, "open screen reader sees the commit");
    CHECK(derivations() == pressured, "open connections never derive again");
    CHECK(read_count(path, key) == 11, "new reader after wrong keys opens");
    printf("screen reader workload: 1 derivation for writer + screen reader + 20 reads; "
           "4 wrong keys derived %llu; next new open derived %llu\n",
           (unsigned long long)(pressured - start - 1),
           (unsigned long long)(derivations() - pressured));
    sqlite3_close_v2(screen);
    sqlite3_close_v2(writer);
}

int main(int argc, char **argv) {
    if (argc != 2)
        return 2;
    folder = argv[1];
    later_connections_do_not_derive();
    wrong_key_and_other_salt_are_rejected();
    same_salt_replacement_derives_again();
    forget_and_file_unchanged();
    derived_key_absent_from_log();
    concurrent_opens_share_one_entry();
    screen_reader_workload();
    if (failures) {
        fprintf(stderr, "derived key memo: %d failures\n", failures);
        return 1;
    }
    printf("derived key memo: 7 cases passed\n");
    return 0;
}
