#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 2
}

# Reject before consulting any runtime input or Xcode signing identity outside the archive phase.
[[ "$(/usr/bin/uname -s)" == Darwin && -z "${CI:-}" && -z "${GITHUB_ACTIONS:-}" &&
("${OROT_LITERT_MODE:-}" == llguidance_v2_signed_archive ||
"${OROT_LITERT_MODE:-}" == llguidance_v2_typed_signed_archive) && "${ACTION:-}" == install &&
"${CONFIGURATION:-}" == Release && "${TARGET_NAME:-}" == OrotMobile &&
"${WRAPPER_NAME:-}" == Orot.app && "${CODE_SIGNING_ALLOWED:-}" == YES &&
"${IPHONEOS_DEPLOYMENT_TARGET:-}" == 17.0 && "${PLATFORM_NAME:-}" == iphoneos &&
"${ARCHS:-}" == arm64 && "${OROT_LITERT_PROOF_SLICE:-}" == ios-arm64 &&
"${DEVELOPMENT_TEAM:-}" =~ ^[A-Z0-9]{10}$ &&
"${EXPANDED_CODE_SIGN_IDENTITY:-}" =~ ^[a-fA-F0-9]{40}$ &&
"${PRODUCT_BUNDLE_IDENTIFIER:-}" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+$ ]] ||
  fail 'Standalone runtime packaging requires the local signed Release archive context'
[[ $# -eq 3 && ("$1" == preflight || "$1" == embed) && "$2" == /* ]] ||
  fail 'Expected preflight or embed and a local runtime stage'

here="$(cd -- "$(dirname -- "$0")" && pwd -P)"
stage="$2"
node_bin="$3"
model_payload_policy="$here/local-model-artifact-policy.mjs"
# Reuse the repository guard on tracked names before consulting staged inputs.
if [[ "$1" == preflight ]]; then
  (cd -- "$here/../.." && "$node_bin" "$model_payload_policy")
fi
identity="$EXPANDED_CODE_SIGN_IDENTITY"
team="$DEVELOPMENT_TEAM"
app_id="$PRODUCT_BUNDLE_IDENTIFIER"
name=OrotLiteRTLM
bundle_id=com.orot.validation.litertlm
inputs="$stage/$name.xcframework/ios-arm64/$name.framework"
policy=ios-llguidance-distribution-approvals.json
profile=llguidance-cpu-verified-stop-v2
typed_header_sha=''
typed_product="${OROT_LITERT_TYPED_PRODUCT_MODE:-off}"
[[ "$typed_product" == off ||
  ("$typed_product" == admission && "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive) ]] ||
  fail 'Typed product admission requires the exact typed archive mode'
if [[ "$OROT_LITERT_MODE" == llguidance_v2_typed_signed_archive ]]; then
  [[ "${OROT_LITERT_SIGNED_SETUP_MODE:-off}" == off &&
    "${OROT_LITERT_SIGNED_OWNER_MODE:-off}" == off ]] ||
    fail 'Typed runtime archive cannot enable product setup or an ordinary owner'
  policy=ios-llguidance-typed-receiver-approvals.json
  profile=llguidance-cpu-typed-receiver-v2
  typed_header_sha=3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b
fi

# No ad-hoc approval or caller-supplied approval path. The committed review binds the exact
# artifact and its metadata to this source profile, signing certificate and enclosing app.
pins="$(
  "$node_bin" --input-type=module - "$here/../release/$policy" \
    "$team" "$app_id" "$identity" "$bundle_id" "$profile" "$typed_header_sha" "$typed_product" <<'NODE'
import { readFileSync } from 'node:fs';
const [, , policy, team, application, certificate, framework, profile, typedHeader, typedProduct] = process.argv;
const { approvals } = JSON.parse(readFileSync(policy, 'utf8'));
const digest = /^[a-f0-9]{64}$/;
const eligible = Array.isArray(approvals) && approvals.filter(entry =>
  entry?.upstream === '5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83' &&
  entry.profile === profile &&
  (typedHeader === '' || entry.typedHeaderSHA256 === typedHeader) &&
  (typedProduct !== 'admission' || entry.typedProductAdmission === true) &&
  entry.platform === 'ios-arm64' && entry.teamID === team &&
  entry.appBundleID === application && entry.frameworkBundleID === framework &&
  entry.certificateSHA1 === certificate.toLowerCase() &&
  typeof entry.imageSHA256 === 'string' && digest.test(entry.imageSHA256) &&
  typeof entry.plistSHA256 === 'string' && digest.test(entry.plistSHA256) &&
  typeof entry.rightsReview === 'string' && entry.rightsReview.trim(),
);
if (!eligible || eligible.length !== 1) throw new Error('No exact LLGuidance distribution approval');
const [{ imageSHA256, plistSHA256 }] = eligible;
process.stdout.write(imageSHA256 + ' ' + plistSHA256);
NODE
)"

hash_pair() {
  local image plist
  image="$(/usr/bin/shasum -a 256 "$1/$name")" || return 1
  plist="$(/usr/bin/shasum -a 256 "$1/Info.plist")" || return 1
  printf '%s %s' "${image%% *}" "${plist%% *}"
}

# Use the same independent pinned-inventory, image and Apple ABI checks as the unsigned mode.
if [[ -n "$typed_header_sha" ]]; then
  "$node_bin" "$here/verify-ios-llguidance-link-proof.mjs" "$stage" \
    --signed-typed-receiver-v2 "${pins%% *}"
else
  "$node_bin" "$here/verify-ios-llguidance-link-proof.mjs" "$stage"
fi
[[ "$(hash_pair "$inputs")" == "$pins" ]] || fail 'Unapproved LLGuidance runtime or metadata bytes'
if [[ "$1" == preflight ]]; then exit 0; fi

[[ "${FRAMEWORKS_FOLDER_PATH:-}" == Orot.app/Frameworks && "${TARGET_BUILD_DIR:-}" == /* &&
  -d "$TARGET_BUILD_DIR" && ! -L "$TARGET_BUILD_DIR" &&
  "$(cd -- "$TARGET_BUILD_DIR" && pwd -P)" == "$TARGET_BUILD_DIR" ]] ||
  fail 'Expected the canonical owned archive build directory'
product="$TARGET_BUILD_DIR/Orot.app"
embed="$TARGET_BUILD_DIR/$FRAMEWORKS_FOLDER_PATH"
destination="$embed/$name.framework"
companion="$embed/GemmaModelConstraintProvider.framework"
receipt="$product/OrotLLGuidanceSignedRuntime.json"
[[ -d "$product" && ! -L "$product" && ! -L "$embed" &&
  ! -e "$destination" && ! -L "$destination" && ! -e "$companion" && ! -L "$companion" && ! -e "$receipt" && ! -L "$receipt" ]] ||
  fail 'Archive destination already has a runtime or is not owned'

# Scan only the owned build product, never the app's sandbox or downloaded files.
"$node_bin" "$model_payload_policy" --app-bundle "$product"

graph_receipt="$product/OrotTypedGraphMain.json"
if [[ "$typed_product" == admission ]]; then
  [[ ! -e "$graph_receipt" && ! -L "$graph_receipt" ]] || fail 'Archive already has a typed Graph receipt'
fi

umask 077
scratch="$(/usr/bin/mktemp -d "$TARGET_BUILD_DIR/.orot-llguidance-sign.XXXXXXXX")"
trap '/bin/rm -rf -- "$scratch"' EXIT
if [[ "$typed_product" == admission ]]; then
  "$node_bin" "$here/ios-typed-graph-receipt.mjs" "$product" "$app_id" "$scratch/OrotTypedGraphMain.json"
fi
signed="$scratch/$name.framework"
/bin/mkdir "$signed"
/bin/cp "$inputs/$name" "$inputs/Info.plist" "$signed/"
# The exact private copy, not merely the original staged path, is what will be signed.
[[ "$(hash_pair "$signed")" == "$pins" ]] || fail 'Runtime bytes changed before signing'
/usr/bin/codesign --force --sign "$identity" --timestamp=none "$signed"

verify_signature() {
  local display certificate entitlements
  /usr/bin/codesign --verify --strict "$1" || return 1
  display="$(/usr/bin/codesign --display --verbose=4 "$1" 2>&1)" || return 1
  grep -Fxq "TeamIdentifier=$team" <<<"$display" || return 1
  grep -Fxq "Identifier=$bundle_id" <<<"$display" || return 1
  if [[ -n "$typed_header_sha" ]]; then
    entitlements="$(/usr/bin/codesign --display --entitlements :- "$1")" || return 1
    [[ -z "$entitlements" ]] || return 1
  fi
  /usr/bin/codesign --display --extract-certificates="$scratch/signing-leaf" "$1" || return 1
  certificate="$(/usr/bin/shasum "$scratch/signing-leaf0")" || return 1
  [[ "${certificate%% *}" == "$(printf '%s' "$identity" | /usr/bin/tr '[:upper:]' '[:lower:]')" ]]
}

verify_signature "$signed" || fail 'Runtime signature does not match the approved certificate'
# Xcode signs the enclosing app later. No resource files or external dependencies are copied.
[[ ! -L "$embed" && ! -e "$destination" && ! -L "$destination" &&
  ! -e "$companion" && ! -L "$companion" && ! -e "$receipt" && ! -L "$receipt" ]] || fail 'Archive destination changed'
/bin/mkdir -p "$embed"
/bin/mv -n "$signed" "$embed/"
[[ ! -e "$signed" && ! -L "$destination" ]] || fail 'Refusing to overwrite an archive framework'
verify_signature "$destination" || fail 'Archive runtime signature did not survive embedding'

# Capture the post-sign bytes only after strict verification in the final bundle path.
# Xcode seals this fixed receipt as part of the enclosing app; it is not a runtime grant.
signed_pins="$(hash_pair "$destination")"
read -r image_sha plist_sha <<<"$signed_pins"
"$node_bin" --input-type=module - "$scratch/OrotLLGuidanceSignedRuntime.json" \
  "$app_id" "$bundle_id" "$image_sha" "$plist_sha" "$profile" "$typed_header_sha" "$typed_product" <<'NODE'
import { writeFileSync } from 'node:fs';
const [, , path, appBundleID, frameworkBundleID, imageSHA256, plistSHA256, profile, typedHeaderSHA256, typedProduct] = process.argv;
if (![imageSHA256, plistSHA256].every(value => /^[a-f0-9]{64}$/.test(value))) {
  throw new Error('Missing embedded framework digests');
}
const receipt = {
  schema: typedHeaderSHA256 ? 2 : 1,
  profile,
  ...(typedHeaderSHA256 ? { typedHeaderSHA256 } : {}),
  ...(typedProduct === 'admission' ? { typedProductAdmission: true } : {}),
  upstream: '5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83',
  appBundleID,
  frameworkBundleID,
  imageSHA256,
  plistSHA256,
};
writeFileSync(path, JSON.stringify(receipt) + '\n', { flag: 'wx', mode: 0o644 });
NODE
/bin/mv -n "$scratch/OrotLLGuidanceSignedRuntime.json" "$product/"
[[ ! -e "$scratch/OrotLLGuidanceSignedRuntime.json" && -f "$receipt" && ! -L "$receipt" ]] ||
  fail 'Refusing to overwrite the signed runtime receipt'

if [[ "$typed_product" == admission ]]; then
  # Derive the receipt again from the final app source, not the intermediate bundle.
  "$node_bin" "$here/ios-typed-graph-receipt.mjs" "$product" "$app_id" "$scratch/GraphReadback.json"
  /usr/bin/cmp -s "$scratch/OrotTypedGraphMain.json" "$scratch/GraphReadback.json" ||
    fail 'Typed Graph source changed during runtime embedding'
  /bin/mv -n "$scratch/OrotTypedGraphMain.json" "$product/"
  [[ ! -e "$scratch/OrotTypedGraphMain.json" && -f "$graph_receipt" && ! -L "$graph_receipt" ]] ||
    fail 'Refusing to overwrite a typed Graph receipt'
fi

# Recheck the completed embed product before Xcode signs the enclosing app.
"$node_bin" "$model_payload_policy" --app-bundle "$product"
