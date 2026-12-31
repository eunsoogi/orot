import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { resolve } from 'node:path';
import { releaseBundleEnvironment, reportReleaseBundle } from './ios-release-bundle.mjs';
import { iosTestBuildSpec } from './ios-test-config.mjs';
import { productContext } from './ios-test-product-context.mjs';
import { iosTestResourceSampler } from './ios-test-resources.mjs';
import { verifyIosEagerModules } from './verify-ios-eager-modules.mjs';
import { verifyIosFabricProvider } from './verify-ios-fabric-registrations.mjs';

const [profile, directory] = process.argv.slice(2);
if (!directory) throw new Error('Usage: build-ios-tests.mjs <profile> <derived-data>');
const spec = iosTestBuildSpec(profile);
if (process.env.GITHUB_ACTIONS === 'true') productContext(process.cwd(), profile);
// Only the hosted Release test product looks for a bundle from Linux. Every other build bundles as before.
const releaseBundle = releaseBundleEnvironment(spec, resolve(directory));
// Generic build products have no simulator dependency. Consumers boot only after verification.
mkdirSync(dirname(resolve(directory)), { recursive: true });
const stopSampling = await iosTestResourceSampler(resolve(directory) + '.resources.jsonl');
const compilationCache = process.env.OROT_IOS_COMPILE_CACHE;
const started = Date.now();
// Keep Xcode diagnostics visible and fail product generation when a warning appears.
const result = spawn(
  process.execPath,
  [
    'scripts/ci/fail-on-warning.mjs',
    '--',
    'xcodebuild',
    'build-for-testing',
    // Exact-source acceptance must fail on incompatible pins, not silently resolve newer packages.
    '-disableAutomaticPackageResolution',
    '-onlyUsePackageVersionsFromResolvedFile',
    '-quiet',
    '-jobs',
    '3',
    '-workspace',
    'apps/mobile/ios/OrotMobile.xcworkspace',
    '-scheme',
    spec.scheme,
    '-configuration',
    spec.configuration,
    '-sdk',
    'iphonesimulator',
    '-destination',
    'generic/platform=iOS Simulator',
    '-derivedDataPath',
    resolve(directory),
    'ARCHS=' + spec.architecture,
    'ONLY_ACTIVE_ARCH=YES',
    'ENABLE_TESTABILITY=' + spec.testability,
    // Packaging keeps only the runnable apps, so separate dSYM bundles and the editor index are never used.
    'DEBUG_INFORMATION_FORMAT=dwarf',
    'COMPILER_INDEX_STORE_ENABLE=NO',
    'OTHER_SWIFT_FLAGS=' + spec.compilerFlags,
    'GCC_PREPROCESSOR_DEFINITIONS=' + spec.preprocessorFlags,
    'OROT_NATIVE_CACHE_TEST_FLAGS=' + spec.nativeCacheTestFlags,
    'CODE_SIGNING_ALLOWED=' + spec.signing.allowed,
    'CODE_SIGN_IDENTITY=' + spec.signing.identity,
    'DEVELOPMENT_TEAM=' + spec.signing.team,
    // Only hosted builds set this path. The cache returns the same compiler output.
    // The remarks put every hit and miss into the activity log, so a run can show what it compiled again.
    ...(compilationCache
      ? [
          'COMPILATION_CACHE_ENABLE_CACHING=YES',
          'COMPILATION_CACHE_CAS_PATH=' + resolve(compilationCache),
          'COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS=YES',
        ]
      : []),
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, ...releaseBundle, FORCE_BUNDLING: '1', ENTRY_FILE: spec.entry },
  },
);
let status = 1;
try {
  const xcodeStatus = await new Promise((resolveStatus, reject) => {
    result.once('error', reject);
    result.once('exit', (code, signal) => resolveStatus(signal ? 1 : (code ?? 1)));
  });
  // Xcode can regenerate the provider, so only certify the post-build output.
  if (xcodeStatus === 0) {
    verifyIosEagerModules();
    verifyIosFabricProvider();
    reportReleaseBundle(releaseBundle);
  }
  status = xcodeStatus;
} catch (error) {
  console.error(error);
} finally {
  try {
    await stopSampling();
  } catch (error) {
    console.error(error);
    if (status === 0) status = 1;
  }
  console.log(`IOS_BUILD_STAGE elapsed_ms=${Date.now() - started} exit=${status}`);
  process.exitCode = status;
}
