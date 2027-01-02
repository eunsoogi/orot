#pragma once

#include "SqliteQuery.hpp"
#include <jsi/jsi.h>
#include <cmath>
#include <cstring>

namespace orot::storage {

namespace jsi = facebook::jsi;

// Values are projected entirely on the authorized JS runtime before
// dispatch. No JSI object or borrowed JS backing buffer reaches the worker.
inline Value sqlValue(jsi::Runtime &runtime, const jsi::Value &value) {
    if (value.isNull() || value.isUndefined())
        return nullptr;
    if (value.isBool())
        return value.getBool();
    if (value.isNumber())
        return value.getNumber();
    if (value.isString())
        return value.getString(runtime).utf8(runtime);
    if (!value.isObject())
        throw SqliteError(SQLITE_MISMATCH);
    auto object = value.getObject(runtime);
    if (object.isArrayBuffer(runtime)) {
        auto buffer = object.getArrayBuffer(runtime);
        const auto size = buffer.size(runtime);
        return size == 0 ? Blob{} : Blob(buffer.data(runtime), buffer.data(runtime) + size);
    }

    auto constructor = runtime.global().getPropertyAsFunction(runtime, "ArrayBuffer");
    if (!constructor.getPropertyAsFunction(runtime, "isView").call(runtime, object).getBool())
        throw SqliteError(SQLITE_MISMATCH);
    auto backing = object.getPropertyAsObject(runtime, "buffer");
    if (!backing.isArrayBuffer(runtime))
        throw SqliteError(SQLITE_MISMATCH);
    auto buffer = backing.getArrayBuffer(runtime);
    const auto offsetValue = object.getProperty(runtime, "byteOffset");
    const auto lengthValue = object.getProperty(runtime, "byteLength");
    if (!offsetValue.isNumber() || !lengthValue.isNumber())
        throw SqliteError(SQLITE_MISMATCH);
    const double offset = offsetValue.getNumber(), length = lengthValue.getNumber();
    const auto size = buffer.size(runtime);
    // Bound checks protect the native byte copy; only the view's actual
    // extent is copied, not the unrelated bytes in its backing buffer.
    if (!std::isfinite(offset) || !std::isfinite(length) || offset < 0 || length < 0 ||
        std::trunc(offset) != offset || std::trunc(length) != length ||
        offset > static_cast<double>(size) || length > static_cast<double>(size) - offset)
        throw SqliteError(SQLITE_MISMATCH);
    if (length == 0)
        return Blob{};
    const auto *start = buffer.data(runtime) + static_cast<std::size_t>(offset);
    return Blob(start, start + static_cast<std::size_t>(length));
}

inline std::vector<Value> sqlParameters(jsi::Runtime &runtime, const jsi::Value &parameters) {
    if (parameters.isNull() || parameters.isUndefined())
        return {};
    if (!parameters.isObject())
        throw SqliteError(SQLITE_MISMATCH);
    auto object = parameters.getObject(runtime);
    if (!object.isArray(runtime))
        throw SqliteError(SQLITE_MISMATCH);
    auto array = object.getArray(runtime);
    std::vector<Value> result;
    result.reserve(array.size(runtime));
    for (std::size_t i = 0; i < array.size(runtime); ++i)
        result.emplace_back(sqlValue(runtime, array.getValueAtIndex(runtime, i)));
    return result;
}

// Result projection likewise runs only on the original live JS runtime.
inline jsi::Value jsValue(jsi::Runtime &runtime, const Value &value) {
    return std::visit(
        [&](const auto &item) -> jsi::Value {
            using T = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<T, std::nullptr_t>)
                return jsi::Value::null();
            else if constexpr (std::is_same_v<T, bool> || std::is_same_v<T, double>)
                return jsi::Value(item);
            else if constexpr (std::is_same_v<T, std::string>)
                return jsi::String::createFromUtf8(runtime, item);
            else {
                auto bufferObject =
                    runtime.global()
                        .getPropertyAsFunction(runtime, "ArrayBuffer")
                        .callAsConstructor(runtime, static_cast<double>(item.size()))
                        .getObject(runtime);
                auto buffer = bufferObject.getArrayBuffer(runtime);
                if (!item.empty())
                    std::memcpy(buffer.data(runtime), item.data(), item.size());
                return bufferObject;
            }
        },
        value);
}

inline jsi::Object sqlResult(jsi::Runtime &runtime, const QueryResult &result) {
    jsi::Array rows(runtime, result.rows.size());
    for (std::size_t i = 0; i < result.rows.size(); ++i) {
        jsi::Object row(runtime);
        for (const auto &[name, value] : result.rows[i].fields)
            row.setProperty(runtime, jsi::String::createFromUtf8(runtime, name),
                            jsValue(runtime, value));
        rows.setValueAtIndex(runtime, i, std::move(row));
    }
    jsi::Object object(runtime);
    object.setProperty(runtime, "rows", std::move(rows));
    object.setProperty(runtime, "rowsAffected", static_cast<double>(result.rowsAffected));
    return object;
}

} // namespace orot::storage
