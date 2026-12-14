import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { runtimeSymbols } from './model-free-ios-runtime-preflight.mjs';

// Exact normalized CPU/LLGuidance images from the reviewed 5a1cfa11 device/simulator proof.
const pins = {
  'ios-arm64': 'a57296157737c404f9c9d16735908eec18bb918a19afc921669f32c56107fe38',
  'ios-arm64-simulator': '9bde281d3eab91a65f06f78b9bd2ffcddefb447e0f8ffd6789c4b1621cd62ce9',
};
const framework = 'OrotLiteRTLM';
const installName = '@rpath/OrotLiteRTLM.framework/OrotLiteRTLM';
const headers = [
  'api_export.h',
  'conversation.h',
  'embedding_engine.h',
  'engine.h',
  'error_reporter.h',
  'experimental.h',
  'model_info.h',
  'model_sync.h',
];
const [, , root, mode, approvedImage, ...extra] = process.argv;
const typed = mode === '--signed-typed-receiver-v2';
const typedHeader = 'orot_tool_receiver_v2.h';
const typedHeaderSHA256 = '3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b';
const typedSymbols = ['create', 'start', 'cancel', 'wait_drain', 'replay', 'delete_quiescent'].map(
  (operation) => `litert_lm_orot_tool_receiver_${operation}_v2`,
);
function requireProof(condition, reason) {
  if (!condition) throw new Error(reason);
}

requireProof(
  process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
  'Standalone LLGuidance proof requires a local Apple SDK',
);
requireProof(
  extra.length === 0 &&
    (typed ? /^[a-f0-9]{64}$/.test(approvedImage ?? '') : mode === undefined) &&
    root?.startsWith('/') &&
    realpathSync(root) === root,
  'Provide the canonical absolute path of the closed local runtime stage',
);
const options = { encoding: 'utf8', timeout: 60_000, maxBuffer: 8 * 1024 * 1024 };
const run = (tool, args) => execFileSync('/usr/bin/xcrun', [tool, ...args], options);
const plist = (path) =>
  JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], options));

function exactDirectory(directory, entries) {
  const stat = lstatSync(directory);
  requireProof(stat.isDirectory() && !stat.isSymbolicLink(), 'Linked or invalid stage directory');
  const observed = readdirSync(directory);
  requireProof(
    observed.length === entries.length && entries.every((name) => observed.includes(name)),
    'Unexpected entry in the closed LLGuidance stage',
  );
}

function requireFile(path) {
  const stat = lstatSync(path);
  requireProof(stat.isFile() && !stat.isSymbolicLink(), 'Linked or invalid LLGuidance stage file');
}

const wrapper = framework + '.xcframework';
const slices = typed ? ['ios-arm64'] : Object.keys(pins);
exactDirectory(root, [wrapper]);
const xcframework = join(root, wrapper);
exactDirectory(xcframework, ['Info.plist', ...slices]);
const wrapperInfo = join(xcframework, 'Info.plist');
requireFile(wrapperInfo);
const libraries = plist(wrapperInfo).AvailableLibraries;
requireProof(Array.isArray(libraries) && libraries.length === slices.length, 'Invalid slice list');

for (const slice of slices) {
  const simulator = slice === 'ios-arm64-simulator';
  const matches = libraries.filter((value) => value.LibraryIdentifier === slice);
  const [entry] = matches;
  requireProof(
    matches.length === 1 &&
      entry.LibraryPath === framework + '.framework' &&
      entry.SupportedPlatform === 'ios' &&
      JSON.stringify(entry.SupportedArchitectures) === '["arm64"]' &&
      entry.SupportedPlatformVariant === (simulator ? 'simulator' : undefined),
    'Unexpected LLGuidance XCFramework metadata',
  );
  const platformRoot = join(xcframework, slice);
  exactDirectory(platformRoot, [entry.LibraryPath]);
  const bundle = join(platformRoot, entry.LibraryPath);
  exactDirectory(bundle, ['Headers', 'Info.plist', framework]);
  const headersRoot = join(bundle, 'Headers');
  exactDirectory(headersRoot, ['c']);
  const cHeaders = join(headersRoot, 'c');
  const expectedHeaders = typed ? [...headers, typedHeader] : headers;
  exactDirectory(cHeaders, expectedHeaders);
  for (const file of expectedHeaders) requireFile(join(cHeaders, file));
  if (typed) {
    const header = join(cHeaders, typedHeader);
    requireProof(lstatSync(header).size < 16 * 1024, 'Oversized typed receiver header');
    requireProof(
      (await sha256(header)) === typedHeaderSHA256,
      'Unexpected typed receiver header bytes',
    );
  }

  const info = join(bundle, 'Info.plist');
  const image = join(bundle, framework);
  requireFile(info);
  requireFile(image);
  const attributes = plist(info);
  requireProof(
    attributes.CFBundleExecutable === framework &&
      attributes.CFBundlePackageType === 'FMWK' &&
      attributes.CFBundleIdentifier === 'com.orot.validation.litertlm',
    'Unexpected proof framework bundle identity',
  );
  requireProof(
    (await sha256(image)) === (typed ? approvedImage : pins[slice]),
    'Unreviewed LLGuidance image bytes',
  );

  const build = run('vtool', ['-show-build', image]);
  const fields = (name) =>
    build
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter(([key]) => key === name);
  const expectedPlatform = simulator ? 'IOSSIMULATOR' : 'IOS';
  requireProof(
    run('lipo', ['-archs', image]).trim() === 'arm64' &&
      JSON.stringify(fields('platform')) === JSON.stringify([['platform', expectedPlatform]]) &&
      JSON.stringify(fields('minos')) === '[["minos","17.0"]]' &&
      run('otool', ['-D', image]).trim().split('\n').slice(1).join('\n').trim() === installName,
    'Apple SDK tools observed a different LLGuidance slice',
  );

  const exports = new Set(run('nm', ['-gUj', image]).trim().split(/\s+/));
  const imports = run('otool', ['-L', image])
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[0]);
  requireProof(
    runtimeSymbols.every((symbol) => exports.has('_' + symbol)) &&
      (!typed ||
        (typedSymbols.every((symbol) => exports.has('_' + symbol)) &&
          ![...exports].some((symbol) => /^_litert_lm_orot_tool_receiver_.*_v1$/.test(symbol)))) &&
      imports.filter((dependency) => dependency === installName).length === 1 &&
      imports.length > 1 &&
      imports.every(
        (dependency) =>
          dependency === installName ||
          dependency.startsWith('/usr/lib/') ||
          dependency.startsWith('/System/Library/Frameworks/'),
      ),
    'LLGuidance image lacks the reviewed V2 symbols or includes a non-system dependency',
  );
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
