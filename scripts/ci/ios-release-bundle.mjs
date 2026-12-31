// The JavaScript bundle of the Release test product. A Linux job of the same run makes it beside the Mac
// build. The Mac looks for it once, just before it compiles, and never waits: without one it bundles itself.
// One that is there must match this checkout and its own digests, or the build fails.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { iosTestBuildSpec } from './ios-test-config.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Where the Mac job puts the downloaded bundle. */
export const downloadedBundle = 'artifacts/ios-release-bundle';
/** Hermes writes this path into the bundle, so Linux bundles at the path of the hosted Mac build. */
const hostedMacProducts =
  '/Users/runner/work/orot/orot/artifacts/ios-focus/DerivedData/Build/Products/Release-iphonesimulator';
const appName = 'Orot.app';
/** Settings of `react-native-xcode.sh` that change what it writes. Neither side sets one today. */
const flagNames = [
  'BUNDLE_COMMAND',
  'BUNDLE_CONFIG',
  'BUNDLE_NAME',
  'CLI_PATH',
  'CONFIG_CMD',
  'CONFIG_JSON',
  'EXTRA_PACKAGER_ARGS',
  'NODE_ARGS',
  'PROJECT_ROOT',
  'SKIP_BUNDLING',
  'SOURCEMAP_FILE',
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const packageAt = (path) => {
  const { version } = JSON.parse(readFileSync(path, 'utf8'));
  return { directory: dirname(path), version };
};

function bundleTools() {
  const resolveFrom = (directory, name) =>
    packageAt(createRequire(join(directory, 'package.json')).resolve(name + '/package.json'));
  const reactNative = resolveFrom(join(root, 'apps/mobile'), 'react-native');
  const cli = resolveFrom(reactNative.directory, '@react-native/community-cli-plugin');
  return {
    reactNative,
    metro: resolveFrom(cli.directory, 'metro'),
    // The Mac build also takes its Hermes compiler from this package.
    hermesCompiler: resolveFrom(reactNative.directory, 'hermes-compiler'),
  };
}

/** Everything that decides the bytes of the bundle, read from this checkout and its installed tools. */
export function bundleIdentity({ products, entry }, env = process.env) {
  const tools = bundleTools();
  const script = (name) => sha256(readFileSync(join(tools.reactNative.directory, 'scripts', name)));
  const gitEnv = { ...env };
  delete gitEnv.DEVELOPER_DIR;
  return {
    schema: 1,
    sourceSha: execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      env: gitEnv,
    }).trim(),
    runId: env.GITHUB_RUN_ID ?? null,
    entry,
    products,
    flags: {
      configuration: 'Release',
      platform: 'iphonesimulator',
      hermes: env.USE_HERMES !== 'false',
      ...Object.fromEntries(flagNames.filter((name) => env[name]).map((name) => [name, env[name]])),
      // The remaining flags are written in these two files.
      bundleScript: script('react-native-xcode.sh'),
      hermesGlobals: script('orot-hermes-globals.js'),
    },
    versions: {
      node: process.versions.node,
      reactNative: tools.reactNative.version,
      metro: tools.metro.version,
      hermesCompiler: tools.hermesCompiler.version,
    },
    lockfile: sha256(readFileSync(join(root, 'pnpm-lock.yaml'))),
  };
}

function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((item) => !item.isDirectory())
    .map((item) => {
      const path = join(item.parentPath, item.name);
      if (!item.isFile())
        throw new Error('Release bundle holds something else than files: ' + path);
      return path.slice(directory.length + 1);
    })
    .sort();
}

const describeFiles = (directory) =>
  listFiles(directory).map((path) => {
    const bytes = readFileSync(join(directory, path));
    return { path, size: bytes.length, sha256: sha256(bytes) };
  });

/** Both jobs print this, so the logs of one commit can be compared line by line. */
function printDigests(files) {
  for (const { path, sha256: digest } of files)
    console.log(`IOS_RELEASE_BUNDLE_FILE ${digest} ${path}`);
}

/** Bundle on Linux with the script of the Xcode phase, then keep the files with their manifest. */
function create(output) {
  const { entry } = iosTestBuildSpec('core');
  const { reactNative, hermesCompiler } = bundleTools();
  const app = join(hostedMacProducts, appName);
  rmSync(app, { recursive: true, force: true });
  mkdirSync(app, { recursive: true });
  execFileSync('bash', [join(reactNative.directory, 'scripts/react-native-xcode.sh')], {
    cwd: join(root, 'apps/mobile/ios'),
    stdio: 'inherit',
    env: {
      ...process.env,
      CONFIGURATION: 'Release',
      PLATFORM_NAME: 'iphonesimulator',
      CONFIGURATION_BUILD_DIR: hostedMacProducts,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: appName,
      PROJECT_DIR: join(root, 'apps/mobile/ios'),
      FORCE_BUNDLING: '1',
      ENTRY_FILE: entry,
      NODE_BINARY: process.execPath,
      HERMES_CLI_PATH: join(hermesCompiler.directory, 'hermesc/linux64-bin/hermesc'),
    },
  });
  const manifest = {
    ...bundleIdentity({ products: hostedMacProducts, entry }),
    files: describeFiles(app),
  };
  rmSync(output, { recursive: true, force: true });
  cpSync(app, join(output, appName), { recursive: true });
  writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ ...manifest, files: undefined }, null, 2));
  printDigests(manifest.files);
}

/** Refuse a bundle of another commit, run, entry, path, flag, tool or lockfile, or with other files. */
export function verifyBundle(directory, expected) {
  const { files, ...identity } = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const differences = [...new Set([...Object.keys(expected), ...Object.keys(identity)])].filter(
    (key) => !isDeepStrictEqual(identity[key], expected[key]),
  );
  if (differences.length)
    throw new Error('Release bundle from Linux differs from this build in: ' + differences);
  const actual = describeFiles(join(directory, appName));
  if (!actual.some(({ path }) => path === 'main.jsbundle') || !isDeepStrictEqual(files, actual))
    throw new Error('Release bundle from Linux differs from the digests in its manifest');
}

/** Look once. The returned variables make the Xcode phase use the bundle, or record why it does not. */
export function releaseBundleEnvironment({ entry, configuration }, derivedData, env = process.env) {
  const download = env.OROT_IOS_RELEASE_BUNDLE_DOWNLOAD;
  if (!download || download === 'skipped') return {};
  if (configuration !== 'Release') throw new Error('Only the Release test product has this bundle');
  const directory = join(root, downloadedBundle);
  const found =
    download === 'success' && existsSync(directory) && readdirSync(directory).length > 0;
  const products = join(derivedData, 'Build/Products/Release-iphonesimulator');
  // The phase checks again. This first check stops a wrong bundle before the long compilation.
  if (found) verifyBundle(directory, bundleIdentity({ products, entry }, env));
  const record = join(dirname(derivedData), 'release-bundle.jsonl');
  rmSync(record, { force: true });
  return {
    OROT_IOS_BUNDLE_SCRIPT: join(root, 'scripts/ci/ios-release-bundle-phase.sh'),
    OROT_IOS_RELEASE_BUNDLE: found ? directory : '',
    OROT_IOS_RELEASE_BUNDLE_REASON: found
      ? 'verified'
      : download === 'success'
        ? 'not-there'
        : 'download-failed',
    OROT_IOS_RELEASE_BUNDLE_RECORD: record,
  };
}

/** Runs as the Xcode phase, before Xcode signs the app. */
function phase(env = process.env) {
  const started = Date.now();
  const app = join(env.CONFIGURATION_BUILD_DIR, env.UNLOCALIZED_RESOURCES_FOLDER_PATH);
  if (env.CONFIGURATION !== 'Release' || env.PLATFORM_NAME !== 'iphonesimulator')
    throw new Error('Only the Release test product for the Simulator has this bundle phase');
  const directory = env.OROT_IOS_RELEASE_BUNDLE;
  if (directory) {
    const expected = { products: env.CONFIGURATION_BUILD_DIR, entry: env.ENTRY_FILE };
    verifyBundle(directory, bundleIdentity(expected, env));
    cpSync(join(directory, appName), app, { recursive: true });
  } else {
    const script = join(bundleTools().reactNative.directory, 'scripts/react-native-xcode.sh');
    execFileSync(script, { stdio: 'inherit' });
  }
  // The app holds more than the bundle by now. The script writes only `assets` and this file.
  const files = [
    ...describeFiles(join(app, 'assets')).map((file) => ({ ...file, path: 'assets/' + file.path })),
    { path: 'main.jsbundle', sha256: sha256(readFileSync(join(app, 'main.jsbundle'))) },
  ];
  const result = {
    path: directory ? 'linux' : 'mac',
    reason: env.OROT_IOS_RELEASE_BUNDLE_REASON,
    seconds: (Date.now() - started) / 1000,
    files,
  };
  appendFileSync(env.OROT_IOS_RELEASE_BUNDLE_RECORD, JSON.stringify(result) + '\n');
}

/** Xcode hides the output of a phase, so the build prints which way it took. */
export function reportReleaseBundle({ OROT_IOS_RELEASE_BUNDLE_RECORD: record }, env = process.env) {
  if (!record) return;
  const { path, reason, seconds, files } = JSON.parse(readFileSync(record, 'utf8'));
  const digest = files.find((file) => file.path === 'main.jsbundle').sha256;
  const line = `IOS_RELEASE_BUNDLE path=${path} reason=${reason} seconds=${seconds} sha256=${digest}`;
  console.log(line);
  printDigests(files);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\`${line}\`\n\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, output] = process.argv.slice(2);
  if (command === 'create' && output) create(resolve(output));
  else if (command === 'phase') phase();
  else throw new Error('Usage: ios-release-bundle.mjs create <directory> | phase');
}
