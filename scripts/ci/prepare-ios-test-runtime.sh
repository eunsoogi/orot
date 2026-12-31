#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  core | compact | wide | provider-data) exit 0 ;;
  speech) ;;
  *)
    printf 'Expected one supported integration test profile.\n' >&2
    exit 2
    ;;
esac
[[ $# == 1 && "${GITHUB_ACTIONS:-false}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || {
  printf 'Runtime provisioning is restricted to a GitHub-hosted runner.\n' >&2
  exit 2
}

# The runtime below has no Intel half, and the test product is built for arm64 only.
architecture="$(uname -m)"
[[ "$architecture" == arm64 ]] || {
  printf 'The iOS 26.2 test runtime needs an arm64 Mac; this runner is %s.\n' "$architecture" >&2
  exit 1
}

# SDK 27 compiles the app; 26.2 build 23C54 matches the previously measured speech runtime.
# The release number alone selected 23C52. Pin the build and reject silent build drift.
runtime_available() {
  local inventory
  inventory="$(xcrun simctl list runtimes --json)" || return 1
  printf '%s' "$inventory" | node -e '
const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
if (!Array.isArray(data.runtimes)) process.exit(1);
const installed = data.runtimes.find((runtime) =>
  runtime.identifier === "com.apple.CoreSimulator.SimRuntime.iOS-26-2" && runtime.isAvailable);
if (!installed) process.exit(2);
if (installed.buildversion !== "23C54") {
  console.error("Expected iOS 26.2 build 23C54; found " + (installed.buildversion ?? "unknown") + ".");
  process.exit(1);
}
if (!installed.supportedArchitectures?.includes("arm64")) {
  console.error("iOS 26.2 is installed without arm64 support.");
  process.exit(1);
}
console.log("IOS_TEST_RUNTIME " + JSON.stringify({
  build: installed.buildversion, architectures: installed.supportedArchitectures }));
'
}
# Separate the download from the installation in the stage record. A missing record never decides the result.
mark() { node "$(dirname "${BASH_SOURCE[0]}")/ios-job-stages.mjs" mark "$1" || true; }

status=0
runtime_available || status=$?
if [[ "$status" == 0 ]]; then exit 0; fi
# Inventory/parse errors are not evidence that an asset is absent.
[[ "$status" == 2 ]] || exit "$status"
# Xcode installs this runtime as a cryptex. When macOS cannot mount it that way, it starts on a plain disk image
# mount, and the later remount shuts down running Simulators. Register its exported image as a disk image instead.
download="$(mktemp -d "${RUNNER_TEMP:?}/ios-test-runtime.XXXXXX")"
xcodebuild -downloadPlatform iOS -buildVersion 23C54 -architectureVariant arm64 -exportPath "$download"
mark runtime-download
# The export is one bundle with the image under Restore, or the image itself.
images=()
while IFS= read -r image; do images+=("$image"); done < <(find "$download" -name '*.dmg' -type f -size +100M)
[[ ${#images[@]} == 1 ]] || {
  printf 'Expected one exported iOS 26.2 disk image; found %s.\n' "${#images[@]}" >&2
  find "$download" -maxdepth 3 -exec ls -ld {} + >&2
  exit 1
}
node "$(dirname "${BASH_SOURCE[0]}")/ios-test-runtime-disk-image.mjs" "${images[0]}"
runtime_available || {
  printf 'The pinned iOS 26.2 build 23C54 is unavailable after provisioning.\n' >&2
  exit 1
}
mark runtime-install
