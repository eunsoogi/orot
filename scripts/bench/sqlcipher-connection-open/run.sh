#!/usr/bin/env bash
set -euo pipefail

# Synthetic host measurement: first and later encrypted connection opens.
# Usage: run.sh [sqlcipher-amalgamation-dir] [later-connections]
# Defaults to the installed, patched amalgamation. Not an iPhone measurement.
root="$(cd "$(dirname "$0")/../../.." && pwd)"
package="$(node -p "require('path').dirname(require.resolve('@op-engineering/op-sqlite/package.json', {paths: ['$root/apps/mobile']}))")"
codec="${1:-$package/cpp/sqlcipher}"
later="${2:-20}"
work="$(mktemp -d "${TMPDIR:-/tmp}/orot-sqlcipher-open.XXXXXX")"
trap 'rm -rf "$work"' EXIT

defines=(
  -DSQLITE_HAS_CODEC -DSQLITE_TEMP_STORE=3 -DSQLITE_THREADSAFE=2
  -DSQLITE_EXTRA_INIT=sqlcipher_extra_init -DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown
)
compile=(-I "$codec")
link=(-pthread)
if [[ "$(uname -s)" == Darwin ]]; then
  # The same provider as the iOS build.
  defines+=(-DSQLCIPHER_CRYPTO_CC)
  link+=(-framework Security -framework CoreFoundation)
else
  defines+=(-DSQLCIPHER_CRYPTO_OPENSSL)
  read -r -a extra <<<"$(pkg-config --cflags openssl)"
  compile+=("${extra[@]}")
  read -r -a extra <<<"$(pkg-config --libs openssl)"
  link+=("${extra[@]}" -ldl -lm)
fi
if grep -q 'orot_sqlcipher_passphrase_derivations' "$codec/sqlite3.c"; then
  defines+=(-DOROT_SQLCIPHER_KDF_MEMO)
fi
"${CC:-cc}" -O2 "${defines[@]}" "${compile[@]}" -c "$codec/sqlite3.c" -o "$work/sqlcipher.o"
"${CC:-cc}" -O2 "${defines[@]}" "${compile[@]}" "$root/scripts/bench/sqlcipher-connection-open/measure.c" \
  "$work/sqlcipher.o" "${link[@]}" -o "$work/measure"
printf 'amalgamation=%s\nhost=%s %s\n' "$codec" "$(uname -s)" "$(uname -m)"
"$work/measure" "$work/synthetic.db" "$later"
