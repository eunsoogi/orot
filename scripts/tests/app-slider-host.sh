#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
slider_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-app-slider.XXXXXX")"
trap 'rm -rf -- "$slider_root"' EXIT

# Compile shipping range quantization and recording contact ownership directly.
xcrun clang++ -std=c++20 -Wall -Wextra -Werror \
  "$repository_root/scripts/tests/RecordingSeekContactHostRegression.cpp" \
  -o "$slider_root/range-contact"
"$slider_root/range-contact"
