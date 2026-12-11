#!/usr/bin/env bash
set -euo pipefail

# Run from the mobile package, where CocoaPods resolves the pinned workspace.
pod install --project-directory=ios "$@"

# Codegen can finish successfully after silently omitting dependencies whose
# cached autolinking paths no longer exist. Don't hand that provider to Xcode.
node --input-type=module -e '
  import { verifyIosFabricProvider } from "../../scripts/ci/verify-ios-fabric-registrations.mjs";
  verifyIosFabricProvider("ios/build/generated/ios/ReactCodegen/RCTThirdPartyComponentsProvider.mm");
'
