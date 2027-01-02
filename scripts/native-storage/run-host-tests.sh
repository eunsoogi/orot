#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || {
  echo 'Official SQLCipher Apple binary host tests require macOS.' >&2
  exit 2
}
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
work="$(mktemp -d "${TMPDIR:-/tmp}/orot-stock-sqlcipher.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT
app="$root/apps/mobile/ios/OrotMobile"
lock="$root/apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved"
version="$(node -e 'const p=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).pins.find(p=>p.identity==="sqlcipher.swift");if(!p||p.location!=="https://github.com/sqlcipher/SQLCipher.swift.git"||!/^\d+\.\d+\.\d+$/.test(p.state.version))process.exit(1);process.stdout.write(p.state.version)' "$lock")"
# The application's resolved version is the only version owner. SwiftPM itself
# obtains and verifies Zetetic's signed/versioned binary package artifact.
cat >"$work/Package.swift" <<SWIFT
// swift-tools-version: 6.0
import PackageDescription
let package = Package(name: "OrotStockSQLCipherHost", platforms: [.macOS(.v13)],
  dependencies: [.package(url: "https://github.com/sqlcipher/SQLCipher.swift.git", exact: "$version")],
  targets: [
SWIFT
# Real app-owned native sources + existing public SQLite behavior assertions.
# No test uses a vendored SQLite amalgamation or pretends system SQLite is encrypted.
stock=(officialSqlCipherOwner officialSqliteQuery officialSqliteStartup officialConnectionOwner officialBackupDataClear)
public=(physicalClose workerTransaction statementInterrupt cacheSafety cacheFailure cacheAllocation cacheDriver)
add() {
  local target="$1" source="$2" extension="${3:-${2##*.}}"
  mkdir -p "$work/Sources/$target/include/CanonicalStorage"
  cp "$source" "$work/Sources/$target/main.$extension"
  cp "$app/CanonicalStorage/"*.hpp "$work/Sources/$target/include/CanonicalStorage/"
  printf '    .executableTarget(name: "%s", dependencies: [.product(name: "SQLCipher", package: "SQLCipher.swift")], cSettings: [.define("SQLITE_HAS_CODEC")], cxxSettings: [.define("SQLITE_HAS_CODEC"), .headerSearchPath("include/CanonicalStorage")]),\n' "$target" >>"$work/Package.swift"
}
for suite in "${stock[@]}"; do add "$suite" "$root/scripts/native-storage/$suite.test.mm"; done
# Generate the sixteen actual fixed queries from the shipping TypeScript source,
# never from a discontinued native statement cache or any user records.
OROT_NATIVE_MANIFEST_DIR="$work" pnpm --dir apps/mobile run test:jest --runInBand --runTestsByPath src/storage/__tests__/periodRemovalNativeManifest.test.ts
for suite in "${public[@]}"; do add "$suite" "$root/scripts/native-cache/$suite.test.cpp"; done
cp "$work/PeriodRemovalAllowlist.hpp" "$work/Sources/cacheDriver/include/"
add officialSqliteStartupNoClone "$root/scripts/native-storage/officialSqliteStartup.test.mm"
# This one synthetic host target substitutes ENOTSUP for the Apple clone
# syscall, then exercises the actual exclusive COPYFILE_DATA fallback.
sed -i '' '/executableTarget(name: "officialSqliteStartupNoClone"/s/\.define("SQLITE_HAS_CODEC")/\.define("SQLITE_HAS_CODEC"), .define("OROT_SYNTHETIC_NO_CLONE")/g' "$work/Package.swift"
add SQLCipherFeature "$root/scripts/tests/SQLCipherFeatureRegression.c" m
add SQLCipherRangePublic "$root/scripts/tests/SQLCipherRangePublicRegression.c" m
printf '  ], cxxLanguageStandard: .cxx20)\n' >>"$work/Package.swift"
(cd "$work" && swift build --disable-keychain --disable-netrc --jobs 2)
# Verify SwiftPM chose exactly the official application pin (not merely a tag).
node - "$lock" "$work/Package.resolved" <<'JS'
const fs=require('node:fs');
const pin=file=>JSON.parse(fs.readFileSync(file,'utf8')).pins.find(p=>p.identity==='sqlcipher.swift');
const app=pin(process.argv[2]),host=pin(process.argv[3]);
if(!app||!host||app.state.revision!==host.state.revision||app.state.version!==host.state.version)throw Error('Host SQLCipher resolution differs from the application.');
JS
bin="$(cd "$work" && swift build --show-bin-path)"
export DYLD_FRAMEWORK_PATH="$bin${DYLD_FRAMEWORK_PATH:+:$DYLD_FRAMEWORK_PATH}"
for suite in "${stock[@]}" "${public[@]}" officialSqliteStartupNoClone SQLCipherFeature SQLCipherRangePublic; do
  mkdir -p "$work/data-$suite"
  "$bin/$suite" "$work/data-$suite"
done
# Public RN JSI source installed by the frozen pnpm workspace; JavaScriptCore
# is the Mac host runtime, not a claim of iOS Hermes/Simulator verification.
react="$(node -p "require('path').dirname(require.resolve('react-native/package.json', {paths:['./apps/mobile']}))")"
for suite in officialSqliteJsi officialJsiFacade officialRuntimeRegistry; do
  source="$root/scripts/native-storage/$suite.test.mm"
  [[ -f "$source" ]] || source="$root/scripts/native-storage/$suite.test.cpp"
  xcrun --sdk macosx clang++ -std=c++20 -fobjc-arc -fblocks -DOROT_JSC_HOST=1 -DSQLITE_HAS_CODEC=1 \
    -I "$app" -I "$react/ReactCommon" -I "$react/ReactCommon/jsi" -I "$react/ReactCommon/callinvoker" -I "$react/ReactCommon/jsc" \
    -F "$bin" -framework SQLCipher -framework Foundation -framework JavaScriptCore \
    -Wl,-rpath,"$bin" "$source" "$react/ReactCommon/jsi/jsi/jsi.cpp" "$react/ReactCommon/jsc/JSCRuntime.cpp" \
    -o "$work/$suite"
  "$work/$suite"
done
# Existing startup Keychain/protection fixture is synthetic; the native app
# factory and every encryption/open/close/publication operation are real.
mkdir -p "$work/data-officialCanonicalStartup"
xcrun --sdk macosx clang++ -std=c++20 -fobjc-arc -fblocks -DSQLITE_HAS_CODEC=1 \
  -DOROT_STARTUP_TEST_FILE_PROTECTION=1 -DSecItemCopyMatching=OrotSyntheticCopyMatching \
  -DSecItemUpdate=OrotSyntheticUpdate \
  -I "$app" -I "$react/ReactCommon" -I "$react/ReactCommon/jsi" -I "$react/ReactCommon/callinvoker" -I "$react/ReactCommon/jsc" \
  -F "$bin" -framework SQLCipher -framework Foundation -framework JavaScriptCore -framework Security -framework LocalAuthentication \
  -Wl,-rpath,"$bin" "$root/scripts/native-storage/officialCanonicalStartup.test.mm" \
  "$app/CanonicalStorage/OfficialCanonicalFactory.mm" "$app/CanonicalDatabaseFactory.mm" \
  "$react/ReactCommon/jsi/jsi/jsi.cpp" "$react/ReactCommon/jsc/JSCRuntime.cpp" \
  -o "$work/officialCanonicalStartup"
"$work/officialCanonicalStartup" "$work/data-officialCanonicalStartup"
