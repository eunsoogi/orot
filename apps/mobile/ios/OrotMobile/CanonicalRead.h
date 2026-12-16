#pragma once
#import <Foundation/Foundation.h>

// Include after the owning driver's sqlite3.h. Neither helper opens a database.
namespace orot::canonical {
struct Statement {
    sqlite3_stmt *value = nullptr;
    ~Statement() { sqlite3_finalize(value); }
};

// Every query is fixed native SQL. The route may name the selected source,
// not a table, SQL expression, connection, or private settings record.
inline NSArray<NSString *> *texts(sqlite3 *db, const char *sql, NSString *parameter = nil,
                                  NSInteger offset = -1) {
    Statement statement;
    if (sqlite3_prepare_v2(db, sql, -1, &statement.value, nullptr) != SQLITE_OK)
        return nil;
    if (parameter &&
        sqlite3_bind_text(statement.value, 1, parameter.UTF8String,
                          (int)[parameter lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
                          SQLITE_TRANSIENT) != SQLITE_OK)
        return nil;
    if (offset >= 0 && sqlite3_bind_int64(statement.value, 2, offset) != SQLITE_OK)
        return nil;
    NSMutableArray<NSString *> *rows = [NSMutableArray array];
    int status;
    while ((status = sqlite3_step(statement.value)) == SQLITE_ROW) {
        const auto *bytes = sqlite3_column_text(statement.value, 0);
        const int size = sqlite3_column_bytes(statement.value, 0);
        if (!bytes || size < 0 || size > 2000000)
            return nil;
        NSString *row = [[NSString alloc] initWithBytes:bytes
                                                 length:size
                                               encoding:NSUTF8StringEncoding];
        if (!row)
            return nil;
        [rows addObject:row];
    }
    return status == SQLITE_DONE ? rows : nil;
}
} // namespace orot::canonical
