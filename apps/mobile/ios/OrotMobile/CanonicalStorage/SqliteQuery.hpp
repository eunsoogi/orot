#pragma once

#include <SQLCipher/sqlite3.h>
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace orot::storage {

// Matches @orot/storage SqlValue; numeric results retain the JavaScript number
// contract. Byte arrays and embedded-NUL strings are copied while the statement
// owns its values and never retain SQLite's borrowed memory.
using Blob = std::vector<std::uint8_t>;
using Value = std::variant<std::nullptr_t, bool, double, std::string, Blob>;
struct Row {
    std::vector<std::pair<std::string, Value>> fields;
    void set(std::string name, Value value) {
        auto existing = std::find_if(fields.begin(), fields.end(),
                                     [&](const auto &field) { return field.first == name; });
        if (existing == fields.end())
            fields.emplace_back(std::move(name), std::move(value));
        else
            existing->second = std::move(value);
    }
    const Value &at(const std::string &name) const {
        const auto existing = std::find_if(fields.begin(), fields.end(),
                                           [&](const auto &field) { return field.first == name; });
        if (existing == fields.end())
            throw std::out_of_range("SQLite column not found");
        return existing->second;
    }
};
struct QueryResult {
    std::vector<Row> rows;
    sqlite3_int64 rowsAffected = 0;
};

class SqliteError final : public std::runtime_error {
  public:
    explicit SqliteError(int code, const char *nativeMessage = nullptr)
        : std::runtime_error("SQLite error code: " + std::to_string(code) + ", description: " +
                             (nativeMessage ? nativeMessage : sqlite3_errstr(code))),
          code_(code) {}
    int code() const noexcept { return code_; }

  private:
    int code_;
};

inline void checkSqlite(int code, sqlite3 *db = nullptr) {
    if (code != SQLITE_OK)
        throw SqliteError(code, db ? sqlite3_errmsg(db) : nullptr);
}

inline int bindValue(sqlite3_stmt *stmt, int index, const Value &value) {
    return std::visit(
        [&](const auto &item) {
            using T = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<T, std::nullptr_t>)
                return sqlite3_bind_null(stmt, index);
            else if constexpr (std::is_same_v<T, bool>)
                return sqlite3_bind_int(stmt, index, item ? 1 : 0);
            else if constexpr (std::is_same_v<T, double>) {
                // Preserve the app's existing integral JS number binding
                // behavior without an out-of-range floating-to-int cast.
                if (std::isfinite(item) && item >= std::numeric_limits<int>::min() &&
                    item <= std::numeric_limits<int>::max() && std::trunc(item) == item)
                    return sqlite3_bind_int(stmt, index, static_cast<int>(item));
                return sqlite3_bind_double(stmt, index, item);
            } else if constexpr (std::is_same_v<T, std::string>)
                return sqlite3_bind_text64(stmt, index, item.data(), item.size(), SQLITE_TRANSIENT,
                                           SQLITE_UTF8);
            else
                return item.empty() ? sqlite3_bind_zeroblob64(stmt, index, 0)
                                    : sqlite3_bind_blob64(stmt, index, item.data(), item.size(),
                                                          SQLITE_TRANSIENT);
        },
        value);
}

inline Value readColumn(sqlite3_stmt *stmt, int column) {
    switch (sqlite3_column_type(stmt, column)) {
    case SQLITE_INTEGER:
    case SQLITE_FLOAT:
        return sqlite3_column_double(stmt, column);
    case SQLITE_TEXT: {
        const auto *text = sqlite3_column_text(stmt, column);
        const int size = sqlite3_column_bytes(stmt, column);
        if (!text)
            throw SqliteError(SQLITE_NOMEM);
        return std::string(reinterpret_cast<const char *>(text), static_cast<std::size_t>(size));
    }
    case SQLITE_BLOB: {
        const auto *bytes = static_cast<const std::uint8_t *>(sqlite3_column_blob(stmt, column));
        const int size = sqlite3_column_bytes(stmt, column);
        if (size == 0)
            return Blob{};
        if (!bytes)
            throw SqliteError(SQLITE_NOMEM);
        return Blob(bytes, bytes + size);
    }
    case SQLITE_NULL:
        return nullptr;
    default:
        throw SqliteError(SQLITE_MISUSE);
    }
}

// Called only by the selected owner's serialized executor. The transaction
// admission and settlement owner (not this query projection) controls access.
inline QueryResult execute(sqlite3 *db, const std::string &sql,
                           const std::vector<Value> &parameters = {}) {
    QueryResult result;
    const char *tail = sql.c_str();
    while (*tail) {
        sqlite3_stmt *raw = nullptr;
        const char *next = nullptr;
        const int prepare = sqlite3_prepare_v2(db, tail, -1, &raw, &next);
        // Finalize on every bind, step, conversion and allocation failure.
        std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement(raw, sqlite3_finalize);
        checkSqlite(prepare, db);
        tail = next;
        if (!statement)
            continue;
        for (std::size_t index = 0; index < parameters.size(); ++index)
            checkSqlite(bindValue(statement.get(), static_cast<int>(index + 1), parameters[index]),
                        db);
        int step = SQLITE_OK;
        while ((step = sqlite3_step(statement.get())) == SQLITE_ROW) {
            Row row;
            for (int column = 0; column < sqlite3_column_count(statement.get()); ++column) {
                const char *name = sqlite3_column_name(statement.get(), column);
                if (!name)
                    throw SqliteError(SQLITE_NOMEM);
                row.set(name, readColumn(statement.get(), column));
            }
            result.rows.push_back(std::move(row));
        }
        if (step != SQLITE_DONE)
            throw SqliteError(step, sqlite3_errmsg(db));
        result.rowsAffected = sqlite3_changes64(db);
        checkSqlite(sqlite3_finalize(statement.release()), db);
    }
    return result;
}

} // namespace orot::storage
