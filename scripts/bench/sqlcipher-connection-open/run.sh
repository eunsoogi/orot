#!/usr/bin/env bash
set -euo pipefail
# Synthetic host benchmark; not an iPhone performance claim or an internal
# KDF-cache counter. The application lock is the only official version owner.
[[ "$(uname -s)" == Darwin ]] || exit 2
root="$(cd "$(dirname "$0")/../../.." && pwd)"
later="${1:-20}"
lock="$root/apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved"
version="$(node -e 'const p=require(process.argv[1]).pins.find(p=>p.identity==="sqlcipher.swift");if(!p||p.location!=="https://github.com/sqlcipher/SQLCipher.swift.git"||!/^\d+\.\d+\.\d+$/.test(p.state.version))process.exit(1);process.stdout.write(p.state.version)' "$lock")"
work="$(mktemp -d "${TMPDIR:-/tmp}/orot-sqlcipher-open.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/Sources/measure"
cp "$root/scripts/bench/sqlcipher-connection-open/measure.c" "$work/Sources/measure/main.c"
cat >"$work/Package.swift" <<SWIFT
// swift-tools-version: 6.0
import PackageDescription
let package = Package(name: "OrotStockSQLCipherBenchmark", platforms: [.macOS(.v13)],
  dependencies: [.package(url: "https://github.com/sqlcipher/SQLCipher.swift.git", exact: "$version")],
  targets: [.executableTarget(name: "measure", dependencies: [.product(name: "SQLCipher", package: "SQLCipher.swift")],
                               cSettings: [.define("SQLITE_HAS_CODEC")])])
SWIFT
(cd "$work" && swift build --disable-keychain --disable-netrc --jobs 2 --configuration release)
node - "$lock" "$work/Package.resolved" <<'JS'
const fs=require('node:fs');
const pin=f=>JSON.parse(fs.readFileSync(f,'utf8')).pins.find(p=>p.identity==='sqlcipher.swift');
const app=pin(process.argv[2]),host=pin(process.argv[3]);
if(!app||!host||app.state.revision!==host.state.revision||app.state.version!==host.state.version)throw Error('Benchmark SQLCipher resolution differs from the application.');
JS
bin="$(cd "$work" && swift build --configuration release --show-bin-path)"
printf 'official_sqlcipher=%s\nhost=%s %s\n' "$version" "$(uname -s)" "$(uname -m)"
DYLD_FRAMEWORK_PATH="$bin${DYLD_FRAMEWORK_PATH:+:$DYLD_FRAMEWORK_PATH}" "$bin/measure" "$work/synthetic.db" "$later"
