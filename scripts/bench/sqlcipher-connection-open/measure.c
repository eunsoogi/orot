// Synthetic host measurement of encrypted connection opens.
// Compiled against the installed, patched SQLCipher amalgamation and opened
// exactly as the app's driver does: FULLMUTEX, read-only, sqlite3_key_v2 with a
// random 64-character hexadecimal passphrase. The database is generated per run.
// This is not a device measurement.
#include <sqlite3.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef OROT_SQLCIPHER_KDF_MEMO
extern sqlite3_uint64 orot_sqlcipher_passphrase_derivations(void);
#endif

static double now_ms(void) {
    struct timespec value;
    clock_gettime(CLOCK_MONOTONIC, &value);
    return (double)value.tv_sec * 1000.0 + (double)value.tv_nsec / 1e6;
}

static int fail(const char *step, sqlite3 *db) {
    fprintf(stderr, "%s failed: %s\n", step, db ? sqlite3_errmsg(db) : "no handle");
    return 1;
}

static int compare(const void *left, const void *right) {
    double a = *(const double *)left, b = *(const double *)right;
    return (a > b) - (a < b);
}

// Open a new connection and read 20 rows, as an independent overview read does.
static int open_and_read(const char *path, const char *key, double *elapsed) {
    sqlite3 *db = NULL;
    sqlite3_stmt *statement = NULL;
    int rows = 0;
    double started = now_ms();
    if (sqlite3_open_v2(path, &db, SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_READONLY, NULL) != SQLITE_OK)
        return fail("open", db);
    if (sqlite3_key_v2(db, "main", key, (int)strlen(key)) != SQLITE_OK)
        return fail("key", db);
    if (sqlite3_prepare_v2(db, "SELECT id, body FROM rows ORDER BY id LIMIT 20", -1, &statement,
                           NULL) != SQLITE_OK)
        return fail("prepare", db);
    while (sqlite3_step(statement) == SQLITE_ROW)
        rows++;
    sqlite3_finalize(statement);
    sqlite3_close_v2(db);
    *elapsed = now_ms() - started;
    return rows == 20 ? 0 : fail("read", NULL);
}

int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "usage: measure <database-path> <later-connections>\n");
        return 2;
    }
    const char *path = argv[1];
    int later = atoi(argv[2]);
    if (later < 1 || later > 1000)
        return 2;

    // A synthetic random key in the stored key's exact form.
    unsigned char bytes[32];
    char key[65];
    sqlite3_randomness(sizeof bytes, bytes);
    for (size_t i = 0; i < sizeof bytes; i++)
        snprintf(key + i * 2, 3, "%02x", bytes[i]);

    sqlite3 *writer = NULL;
    remove(path);
    if (sqlite3_open_v2(path, &writer, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, NULL) !=
        SQLITE_OK)
        return fail("create", writer);
    if (sqlite3_key_v2(writer, "main", key, (int)strlen(key)) != SQLITE_OK)
        return fail("key", writer);
    if (sqlite3_exec(
            writer,
            "PRAGMA journal_mode=WAL; CREATE TABLE rows(id INTEGER PRIMARY KEY, body TEXT);"
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)"
            " INSERT INTO rows(body) SELECT printf('synthetic row %d', i) FROM n;",
            NULL, NULL, NULL) != SQLITE_OK)
        return fail("seed", writer);
    sqlite3_close_v2(writer);

#ifdef OROT_SQLCIPHER_KDF_MEMO
    // Model a new app run: nothing derived for this file before the first reader.
    extern void orot_sqlcipher_forget_derived_keys(void);
    orot_sqlcipher_forget_derived_keys();
    sqlite3_uint64 before = orot_sqlcipher_passphrase_derivations();
#endif
    double first = 0;
    if (open_and_read(path, key, &first))
        return 1;
    double *times = calloc((size_t)later, sizeof(double));
    if (!times)
        return 1;
    for (int i = 0; i < later; i++)
        if (open_and_read(path, key, &times[i]))
            return 1;
    qsort(times, (size_t)later, sizeof(double), compare);
    printf("first_connection_ms=%.3f\n", first);
    printf("later_connections=%d median_ms=%.3f min_ms=%.3f max_ms=%.3f\n", later, times[later / 2],
           times[0], times[later - 1]);
#ifdef OROT_SQLCIPHER_KDF_MEMO
    printf("passphrase_derivations=%llu\n",
           (unsigned long long)(orot_sqlcipher_passphrase_derivations() - before));
#else
    printf("passphrase_derivations=unavailable\n");
#endif
    memset(key, 0, sizeof key);
    free(times);
    remove(path);
    return 0;
}
