// Synthetic-file helpers for the installed SQLCipher derived-key memo suite.
#pragma once
#define _GNU_SOURCE // memmem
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

static sqlite3_uint64 derivations(void) { return orot_sqlcipher_passphrase_derivations(); }
