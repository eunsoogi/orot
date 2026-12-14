#!/usr/bin/env bash
set -euo pipefail

case "${OROT_LITERT_MODE:-off}" in
  off) exit 0 ;;
  paired_v2_proof | llguidance_v2_proof | llguidance_v2_signed_archive | llguidance_v2_typed_signed_archive) ;;
  *)
    printf '%s\n' 'Unknown local runtime proof mode' >&2
    exit 2
    ;;
esac
case "${1:-}" in
  preflight | embed) ;;
  *)
    printf '%s\n' 'Expected preflight or embed' >&2
    exit 2
    ;;
esac
if [[ "$OROT_LITERT_MODE" == llguidance_v2_signed_archive || "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive ]]; then
  # Archive packaging is a separate local mode, never a product capability switch.
  [[ "$(/usr/bin/uname -s)" == Darwin && -z "${CI:-}" && -z "${GITHUB_ACTIONS:-}" &&
  "${ACTION:-}" == install && "${CONFIGURATION:-}" == Release &&
  "${TARGET_NAME:-}" == OrotMobile && "${WRAPPER_NAME:-}" == Orot.app &&
  "${IPHONEOS_DEPLOYMENT_TARGET:-}" == 17.0 && "${PLATFORM_NAME:-}" == iphoneos &&
  "${CODE_SIGNING_ALLOWED:-}" == YES &&
  "${DEVELOPMENT_TEAM:-}" =~ ^[A-Z0-9]{10}$ &&
  "${EXPANDED_CODE_SIGN_IDENTITY:-}" =~ ^[a-fA-F0-9]{40}$ &&
  "${PRODUCT_BUNDLE_IDENTIFIER:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+$ ]] ||
    {
      printf '%s\n' 'Expected a local signed Release iPhoneOS archive with explicit signing identity' >&2
      exit 2
    }
else
  [[ "${ACTION:-}" == build && "${TARGET_NAME:-}" == OrotMobile &&
    "${CODE_SIGNING_ALLOWED:-}" == NO && "${IPHONEOS_DEPLOYMENT_TARGET:-}" == 17.0 ]] ||
    {
      printf '%s\n' 'The local runtime can only enter the separate unsigned iOS 17 OrotMobile build proof' >&2
      exit 2
    }
fi
case "${PLATFORM_NAME:-}" in
  iphoneos) slice=ios-arm64 ;;
  iphonesimulator) slice=ios-arm64-simulator ;;
  *)
    printf '%s\n' 'Unsupported profile platform' >&2
    exit 2
    ;;
esac
[[ "${ARCHS:-}" == arm64 && "${OROT_LITERT_PROOF_SLICE:-}" == "$slice" ]] ||
  {
    printf '%s\n' 'Use the exact matching arm64 platform slice' >&2
    exit 2
  }

if [[ "$OROT_LITERT_MODE" == llguidance_v2_proof ]]; then
  # The historical source-built images are admitted only in an offline local link proof.
  [[ "$(/usr/bin/uname -s)" == Darwin && -z "${CI:-}" && -z "${GITHUB_ACTIONS:-}" ]] || {
    printf '%s\n' 'Standalone LLGuidance link proof is local-only' >&2
    exit 2
  }
fi

here="$(cd -- "$(dirname -- "$0")" && pwd -P)"
if [[ "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive &&
  "${OROT_LITERT_TYPED_PRODUCT_MODE:-off}" == admission ]]; then
  [[ "${OROT_LITERT_RNCORE_PROFILE:-off}" == typed-source-0.87.1 ]] || {
    printf '%s\n' 'Use the opt-in source-built RNCore for the typed Graph archive' >&2
    exit 2
  }
  "${NODE_BINARY:-node}" "$here/verify-ios-typed-rncore.mjs" \
    "${PODS_ROOT:?Missing source Pods root}" "${REACT_NATIVE_PATH:?Missing authenticated React Native root}"
fi
stage="${OROT_LITERT_RUNTIME_STAGE:?Supply the separately produced authenticated runtime-only stage, not a download URL}"
if [[ "$OROT_LITERT_MODE" == paired_v2_proof ]]; then
  inspection="${OROT_LITERT_RUNTIME_INSPECTION:?Supply Apple tool provenance for this exact runtime pair}"
fi
[[ "$stage" == /* && ("$OROT_LITERT_MODE" != paired_v2_proof || "$inspection" == /*) ]] ||
  {
    printf '%s\n' 'Staging and inspection need absolute paths' >&2
    exit 2
  }

# Use only the headers from the same reviewed CPU/V2 source stage.
headers="${OROT_LITERT_RUNTIME_HEADERS:?Supply the authenticated CLiteRTHeaders root}"
[[ "$headers" == /* ]] ||
  {
    printf '%s\n' 'Expected absolute CLiteRTHeaders root' >&2
    exit 2
  }
(
  cd -- "$headers"
  /usr/bin/shasum -a 256 -c <<'LITERT_HEADER_PINS'
7e1903b2730df7c43fc3a1cac1be74af24719ebcb258fdcf8e20d08833e67301  CLiteRTLM/CLiteRTLM.h
778c200b7424013bdf5106e1f9067b60ca7863c38d4ca9f8fdad37e4e4edc182  c/api_export.h
5ea55258af525152b8318c11e9ed15db03f812207b971bd27c4fbe092b17902b  c/conversation.h
8ed160f7e75a5b5f46bd5d8631296694fac567e927036958328e01a1a5b65c02  c/embedding_engine.h
6fd47f1cf8556c3ac3f77d70492a2b6b05cc59865c354ed34c4c332d0f27af5e  c/engine.h
02f934f1ede54d4c9b926c16420d33b472062e0dc6ab6a9d968eb745f3b0755e  c/error_reporter.h
46b1a37544f459ce268b039fdf229aea14e07d89efee5f0453788e3c60992806  c/experimental.h
2f894113a9ad4e6ce50b23987b99e0cd1a9696075f260313b3054659cff228d4  c/model_info.h
89030537c9156cacdfed5198bc95fd988ad560d14561690c2f2e152a7661ebe3  c/model_sync.h
LITERT_HEADER_PINS
)

if [[ "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive ]]; then
  [[ -f "$headers/c/orot_tool_receiver_v2.h" && ! -L "$headers/c/orot_tool_receiver_v2.h" ]] ||
    {
      printf '%s\n' 'Expected the exact typed receiver header' >&2
      exit 2
    }
  (
    cd -- "$headers"
    /usr/bin/shasum -a 256 -c <<'TYPED_RECEIVER_HEADER'
3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b  c/orot_tool_receiver_v2.h
TYPED_RECEIVER_HEADER
  )
fi

node_bin="${NODE_BINARY:-node}"
if [[ "$OROT_LITERT_MODE" == llguidance_v2_signed_archive || "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive ]]; then
  exec /bin/bash "$here/embed-ios-signed-llguidance-runtime.sh" "$1" "$stage" "$node_bin"
fi
frameworks=(OrotLiteRTLM)
if [[ "$OROT_LITERT_MODE" == llguidance_v2_proof ]]; then
  "$node_bin" "$here/verify-ios-llguidance-link-proof.mjs" "$stage"
else
  frameworks=(GemmaModelConstraintProvider OrotLiteRTLM)
  "$node_bin" --input-type=module - "$stage" "$inspection" "$here/local-medgemma-paired-runtime-pins.json" <<'NODE'
import { readFileSync } from 'node:fs';
const [, , stage, inspection, pinsPath] = process.argv;
const observed = JSON.parse(readFileSync(inspection, 'utf8'));
const pins = JSON.parse(readFileSync(pinsPath, 'utf8'));
if (observed.upstream !== pins.upstream || observed.profile !== pins.profile || observed.slices.length !== Object.keys(pins.images).length ||
    observed.slices.some(s => !Object.hasOwn(pins.images, s.path) || pins.images[s.path] !== s.sha256)) {
  throw new Error('Runtime pair is not the authenticated, reviewed set; no runtime or model substitution');
}
NODE
  "$node_bin" "$here/model-free-ios-runtime-preflight.mjs" "$stage" "$inspection"
  "$node_bin" --input-type=module - "$stage" <<'NODE'
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const [, , stage] = process.argv;
for (const name of ['OrotLiteRTLM', 'GemmaModelConstraintProvider']) {
  const info = join(stage, name + '.xcframework', 'Info.plist');
  const libraries = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', info], { encoding: 'utf8' })).AvailableLibraries;
  if (!Array.isArray(libraries) || libraries.length !== 2) throw new Error('Incorrect XCFramework platform inventory');
  for (const id of ['ios-arm64', 'ios-arm64-simulator']) {
    const entries = libraries.filter(x => x.LibraryIdentifier === id);
    const entry = entries[0];
    if (entries.length !== 1 || entry.LibraryPath !== name + '.framework' ||
        entry.SupportedPlatform !== 'ios' || !Array.isArray(entry.SupportedArchitectures) ||
        entry.SupportedArchitectures.length !== 1 || entry.SupportedArchitectures[0] !== 'arm64' ||
        (id.endsWith('simulator') ? entry.SupportedPlatformVariant !== 'simulator' : entry.SupportedPlatformVariant !== undefined))
      throw new Error('Incorrect exact XCFramework slice identity');
  }
}
NODE

fi

if [[ "$1" == preflight ]]; then exit 0; fi
[[ "${FRAMEWORKS_FOLDER_PATH:-}" == Orot.app/Frameworks &&
  "${TARGET_BUILD_DIR:-}" == /* && ! -L "${TARGET_BUILD_DIR}" ]] ||
  {
    printf '%s\n' 'Unexpected proof product destination' >&2
    exit 2
  }
product="$TARGET_BUILD_DIR/Orot.app"
embed="$TARGET_BUILD_DIR/$FRAMEWORKS_FOLDER_PATH"
[[ ! -L "$product" && ! -L "$embed" ]] ||
  {
    printf '%s\n' 'Proof product must not be linked to another directory' >&2
    exit 2
  }
if [[ "$OROT_LITERT_MODE" == llguidance_v2_proof && (
  -e "$embed/GemmaModelConstraintProvider.framework" || -L "$embed/GemmaModelConstraintProvider.framework") ]] \
  ; then
  printf '%s\n' 'Use an independent proof product; a companion framework is already present' >&2
  exit 2
fi
mkdir -p "$embed"
for name in "${frameworks[@]}"; do
  src="$stage/$name.xcframework/$slice/$name.framework"
  dest="$embed/$name.framework"
  if [[ -e "$dest" || -L "$dest" ]]; then
    [[ -d "$dest" && ! -L "$dest" && ! -L "$dest/$name" && ! -L "$dest/Info.plist" ]] &&
      /usr/bin/cmp -s "$src/$name" "$dest/$name" &&
      /usr/bin/cmp -s "$src/Info.plist" "$dest/Info.plist" &&
      [[ "$(/usr/bin/find "$dest" -mindepth 1 | /usr/bin/wc -l | /usr/bin/tr -d ' ')" == 2 ]] ||
      {
        printf '%s\n' 'Conflicting framework in the proof product; refusing to overwrite' >&2
        exit 2
      }
  else
    mkdir "$dest"
    /bin/cp "$src/$name" "$src/Info.plist" "$dest/"
  fi
done
