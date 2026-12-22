#!/usr/bin/env bash
set -euo pipefail
platform="$(uname -s)"
focused=false
case "${1:-}" in
  '') ;;
  --canonical-open-retry)
    if [[ "$platform" != Darwin ]]; then
      printf '%s\n' 'The canonical startup retry requires macOS JavaScriptCore and Security frameworks.' >&2
      exit 2
    fi
    focused=true
    ;;
  *)
    printf '%s\n' 'Usage: run-tests.sh [--canonical-open-retry]' >&2
    exit 2
    ;;
esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
package="$(node -p "require('path').dirname(require.resolve('@op-engineering/op-sqlite/package.json', {paths: ['./apps/mobile']}))")"
react="$(node -p "require('path').dirname(require.resolve('react-native/package.json', {paths: ['./apps/mobile']}))")"
includes=(-I "$package/cpp" -I "$work" -I "$react/ReactCommon/callinvoker" -I "$react/ReactCommon/jsi")
flags=(-std=c++20 -Wall -Wextra -Werror)
if [[ "$focused" == false ]]; then
  "${CXX:-c++}" "${flags[@]}" "${includes[@]}" -pthread \
    scripts/native-cache/canonicalRetirement.test.cpp -o "$work/canonical-retirement"
  "$work/canonical-retirement"
  # The installed vendor candidate is the only implementation under test. Query data
  # is static generated source, never a saved user database or runtime bindings.
  node - "$package" "$work" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(process.argv[2], 'cpp/OrotPeriodQueries.hpp'), 'utf8');
const values = source.split('\n').filter(line => line.startsWith('"SELECT id FROM ('));
if (values.length !== 16) throw new Error('Expected exactly sixteen installed native SQL templates');
fs.writeFileSync(path.join(process.argv[3], 'PeriodRemovalAllowlist.hpp'),
  '#pragma once\n#include <string>\n#include <unordered_set>\n' +
  'inline const std::unordered_set<std::string> periodRemovalAllowlist = {\n' + values.join('\n') + '\n};\n');
JS
  link=(-lsqlite3)
  if [[ "$platform" == Linux ]]; then link=(-l:libsqlite3.so.0); fi
  "${CXX:-c++}" "${flags[@]}" scripts/native-cache/appleTranscriptRevisionRead.test.cpp "${link[@]}" -o "$work/apple-transcript-revision"
  "$work/apple-transcript-revision"
  if [[ "$platform" == Darwin ]]; then
    swiftc apps/mobile/ios/OrotMobile/AppleTranscriptPageProjection.swift \
      scripts/native-cache/appleTranscriptPageProjection.test.swift -o "$work/apple-transcript-projection"
    "$work/apple-transcript-projection"
  fi
  for suite in Safety Failure Allocation; do
    "${CXX:-c++}" "${flags[@]}" "${includes[@]}" "scripts/native-cache/cache${suite}.test.cpp" "${link[@]}" -o "$work/$suite"
    "$work/$suite"
  done
  # Upstream bridge warnings are not new candidate code; compile unchanged source separately.
  "${CXX:-c++}" -std=c++20 -ffunction-sections -fdata-sections "${includes[@]}" -c "$package/cpp/OPBridge.cpp" -o "$work/bridge.o"
  "${CXX:-c++}" "${flags[@]}" -ffunction-sections -fdata-sections "${includes[@]}" -c "$package/cpp/OrotCachedExecute.cpp" -o "$work/cache.o"
  sections=("-Wl,--gc-sections")
  if [[ "$platform" == Darwin ]]; then sections=("-Wl,-dead_strip"); fi
  "${CXX:-c++}" "${flags[@]}" "${includes[@]}" scripts/native-cache/cacheDriver.test.cpp "$work/bridge.o" "$work/cache.o" "${link[@]}" "${sections[@]}" -o "$work/driver"
  "$work/driver"
fi
# These suites exercise the shipping encrypted pager, file locking and FTS5.
# The host platform's SQLite cannot cover the SQLCipher connection contract.
codec="$package/cpp/sqlcipher"
codec_defines=(
  -DSQLITE_HAS_CODEC -DSQLITE_ENABLE_FTS5=1 -DSQLITE_TEMP_STORE=3 -DSQLITE_THREADSAFE=2
  -DSQLITE_EXTRA_INIT=sqlcipher_extra_init
  -DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown
)
codec_compile=(-I "$codec")
codec_link=(-pthread)
if [[ "$platform" == Darwin ]]; then
  codec_defines+=(-DSQLCIPHER_CRYPTO_CC)
  codec_link+=(-framework Security -framework CoreFoundation)
else
  codec_defines+=(-DSQLCIPHER_CRYPTO_OPENSSL)
  read -r -a codec_compile <<<"-I$codec $(pkg-config --cflags openssl)"
  read -r -a openssl_link <<<"$(pkg-config --libs openssl)"
  codec_link+=("${openssl_link[@]}" -ldl -lm)
fi
"${CC:-cc}" -O1 "${codec_defines[@]}" "${codec_compile[@]}" \
  -c "$codec/sqlite3.c" -o "$work/sqlcipher.o"
if [[ "$focused" == false ]]; then
  "${CXX:-c++}" -std=c++20 -ffunction-sections -fdata-sections \
    -DOP_SQLITE_USE_SQLCIPHER -DSQLITE_HAS_CODEC -I "$codec" "${includes[@]}" \
    -c "$package/cpp/OPBridge.cpp" -o "$work/cipher-bridge.o"
  for suite in workerTransaction physicalClose; do
    "${CXX:-c++}" "${flags[@]}" -DSQLITE_HAS_CODEC -I "$codec" "${includes[@]}" \
      "scripts/native-cache/$suite.test.cpp" "$work/cipher-bridge.o" \
      "$work/sqlcipher.o" "${codec_link[@]}" "${sections[@]}" -o "$work/$suite"
    "$work/$suite"
  done
  # A screen reader statement handed over before an interrupt never starts (#4065).
  mkdir "$work/statement-interrupt"
  "${CXX:-c++}" "${flags[@]}" -DSQLITE_HAS_CODEC -I "$codec" "${includes[@]}" \
    scripts/native-cache/statementInterrupt.test.cpp "$work/cipher-bridge.o" \
    "$work/sqlcipher.o" "${codec_link[@]}" "${sections[@]}" -o "$work/statement-interrupt-test"
  "$work/statement-interrupt-test" "$work/statement-interrupt"
  # Per-process reuse of the passphrase key derivation, on synthetic files only.
  mkdir "$work/derived-key"
  "${CC:-cc}" -O1 -Wall -Wextra -Werror -DSQLITE_HAS_CODEC -I "$codec" \
    scripts/native-cache/derivedKeyMemo.test.c "$work/sqlcipher.o" "${codec_link[@]}" \
    -o "$work/derived-key-memo"
  "$work/derived-key-memo" "$work/derived-key"
  printf 'Native storage host suites: 10 passed (5 system SQLite, 4 installed SQLCipher, 1 canonical retirement)\n'
fi
if [[ "$platform" == Darwin ]]; then
  # Link the application factory with the pinned driver's real JSI bridge.
  # Simulate Keychain and iOS file protection while observing the real SQLite calls.
  app="$root/apps/mobile/ios/OrotMobile"
  canonical_includes=(-I "$codec" "${includes[@]}" -I "$app" -I "$react/ReactCommon/jsc")
  cipher_flags=(-DOP_SQLITE_USE_SQLCIPHER -DSQLITE_HAS_CODEC)
  "${CXX:-c++}" -std=c++20 -fobjc-arc -DSecItemCopyMatching=OrotSyntheticCopyMatching \
    -DSecItemUpdate=OrotSyntheticUpdate -DOROT_STARTUP_TEST_FILE_PROTECTION \
    "${canonical_includes[@]}" -c "$app/CanonicalDatabaseFactory.mm" -o "$work/canonical-factory.o"
  "${CXX:-c++}" -std=c++20 "${canonical_includes[@]}" "${cipher_flags[@]}" \
    -Dsqlite3_open_v2=OrotObserveOpen -Dsqlite3_close_v2=OrotObserveClose \
    -c "$package/cpp/OPBridge.cpp" -o "$work/canonical-bridge.o"
  "${CXX:-c++}" -std=c++20 -fobjc-arc "${canonical_includes[@]}" "${cipher_flags[@]}" \
    scripts/native-cache/canonicalOpenRetry.test.mm "$work"/canonical-{factory,bridge}.o \
    "$package/cpp"/{OPSqlite,OPDatabase,OPUtils,OPPreparedStatementHostObject,OPThreadPool,OPSmartHostObject,OPDumbHostObject,OrotCachedExecute}.cpp \
    "$react/ReactCommon/jsi/jsi/jsi.cpp" "$react/ReactCommon/jsc/JSCRuntime.cpp" \
    "$work/sqlcipher.o" "${codec_link[@]}" -framework Foundation -framework JavaScriptCore \
    -framework LocalAuthentication -o "$work/canonical-open-retry"
  mkdir "$work/database"
  "$work/canonical-open-retry" "$work/database"
fi
