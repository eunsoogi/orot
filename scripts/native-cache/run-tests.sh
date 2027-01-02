#!/usr/bin/env bash
set -euo pipefail
# These two non-encryption suites remain portable across Linux and macOS.
# Official encrypted app behavior is required in the Mac host lane instead.
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
flags=(-std=c++20 -Wall -Wextra -Werror)
"${CXX:-c++}" "${flags[@]}" -I apps/mobile/ios/OrotMobile/CanonicalStorage -pthread \
  scripts/native-cache/canonicalRetirement.test.cpp -o "$work/canonical-retirement"
"$work/canonical-retirement"
link=(-lsqlite3)
if [[ "$(uname -s)" == Linux ]]; then link=(-l:libsqlite3.so.0); fi
"${CXX:-c++}" "${flags[@]}" scripts/native-cache/appleTranscriptRevisionRead.test.cpp "${link[@]}" -o "$work/apple-transcript-revision"
"$work/apple-transcript-revision"
if [[ "$(uname -s)" == Darwin ]]; then
  swiftc apps/mobile/ios/OrotMobile/AppleTranscriptPageProjection.swift \
    scripts/native-cache/appleTranscriptPageProjection.test.swift -o "$work/apple-transcript-projection"
  "$work/apple-transcript-projection"
fi
