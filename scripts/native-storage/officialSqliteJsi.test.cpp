#ifdef OROT_JSC_HOST
#include "JSCRuntime.h"
#else
#include <hermes/hermes.h>
#endif
#include <jsi/jsi.h>
#include "CanonicalStorage/SqliteJsiValues.hpp"
#include <cassert>
#include <cstdio>

namespace jsi = facebook::jsi;
using namespace orot::storage;

static jsi::Value evaluate(jsi::Runtime &runtime, const std::string &source) {
    return runtime.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(source), "synthetic.js");
}

int main() {
#ifdef OROT_JSC_HOST
    auto runtime = facebook::jsc::makeJSCRuntime();
#else
    auto runtime = facebook::hermes::makeHermesRuntime();
#endif
    auto &rt = *runtime;
    auto values = evaluate(rt, "['환자🌱',true,2.5,null,undefined,"
                               "new Uint8Array([9,8,7,6]).subarray(1,3),"
                               "new Uint8Array([1,2]).buffer,new Uint8Array(0)]");
    const auto parameters = sqlParameters(rt, values);
    assert(parameters.size() == 8);
    assert(std::get<std::string>(parameters[0]) == "환자🌱");
    assert(std::get<bool>(parameters[1]) && std::get<double>(parameters[2]) == 2.5);
    assert(std::holds_alternative<std::nullptr_t>(parameters[3]) &&
           std::holds_alternative<std::nullptr_t>(parameters[4]));
    assert(std::get<Blob>(parameters[5]) == Blob({8, 7}));
    assert(std::get<Blob>(parameters[6]) == Blob({1, 2}));
    assert(std::get<Blob>(parameters[7]).empty());
    QueryResult result;
    result.rowsAffected = 2;
    Row row;
    row.set("z", std::string("환자🌱"));
    row.set("a", Blob({0, 255}));
    row.set("n", nullptr);
    result.rows.push_back(std::move(row));
    rt.global().setProperty(rt, "nativeResult", sqlResult(rt, result));
    assert(evaluate(rt, "nativeResult.rowsAffected===2 && "
                        "Object.keys(nativeResult.rows[0]).join(',')==='z,a,n' && "
                        "nativeResult.rows[0].z==='환자🌱' && "
                        "new Uint8Array(nativeResult.rows[0].a)[1]===255 && "
                        "nativeResult.rows[0].n===null")
               .getBool());
    std::puts("PASS Orot SqlValue/SqlResult public JSI projection, view offsets and ordered rows");
}
