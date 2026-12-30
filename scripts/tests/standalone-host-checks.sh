#!/usr/bin/env bash
set -euo pipefail

# Starts every host check that has a script of its own. native-swift-regressions-host.sh starts this
# list on the Mac job, and native-swift-host-inventory.test.mjs fails when a *-host.sh is missing here.
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# Recording export copies with the shared protected-file guard: on a host that cannot
# create or read protected files those cases are skipped with a reason; the rest still run.
"$repository_root/scripts/tests/recording-export-files-host.sh"

# Recording backup eligibility: a recording excluded moments earlier reads as included,
# in this process and in a second one, once the recording store returns. Same skip guard.
"$repository_root/scripts/tests/recording-backup-eligibility-host.sh"

# The canonical database protection check as device, ordinary Simulator and test Simulator products.
# It scripts Foundation's answers, so it always runs in full, whatever this Mac's volumes support.
"$repository_root/scripts/tests/canonical-protection-host.sh"

# Shipping navigation action tone, page-icon shape and disabled appearance, and native top button frames.
"$repository_root/scripts/tests/navigation-action-appearance-host.sh"
"$repository_root/scripts/tests/top-action-native-host.sh"

# Ownership of a background answer across short leases, and the end of saved recording playback.
"$repository_root/scripts/tests/conversation-native-lease-ownership-host.sh"
"$repository_root/scripts/tests/recording-playback-completion-host.sh"

# Local voice termination ownership and the accepted system End reason. No CallKit or audio capture.
"$repository_root/scripts/tests/voice-duplex-system-end-host.sh"

# The size and the completeness of an Apple model reply, which show that the SDK cut it. No model runs.
"$repository_root/scripts/tests/apple-reply-token-count-host.sh"

# One second request for a transcript page on the ChatGPT plan after a cut reply. No network.
"$repository_root/scripts/tests/selected-encounter-page-repeat-host.sh"

# What native UI tests read, compare and wait for.
"$repository_root/scripts/tests/navigation-geometry-reserved-region-host.sh"
"$repository_root/scripts/tests/transcript-playback-report-host.sh"
"$repository_root/scripts/tests/ui-test-conditions-host.sh"
"$repository_root/scripts/tests/residual-ui-deadlines-host.sh"

# The record of the latest starts: its names, its file and what changed in a widget.
"$repository_root/scripts/tests/cold-overview-host.sh"

# The installed and patched Keychain and SQLCipher packages, so dependencies must be installed.
# The app ships OpenSSL 3, so SQLCipher is linked with the same major version.
"$repository_root/scripts/tests/keychain-query-host.sh"
PKG_CONFIG_PATH="$(brew --prefix openssl@3)/lib/pkgconfig" \
  "$repository_root/scripts/tests/sqlcipher-counter-host.sh"
