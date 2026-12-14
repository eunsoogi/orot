import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Scope: the previously audited paired CPU V2 profile, not LLGuidance,
// any arbitrary LiteRT binary, or a model acquisition path.
const upstream = '5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83';
const frameworks = ['GemmaModelConstraintProvider', 'OrotLiteRTLM'];
export const runtimeSymbols = Object.freeze([
  'litert_lm_conversation_cancel_process',
  'litert_lm_conversation_config_create',
  'litert_lm_conversation_config_delete',
  'litert_lm_conversation_config_set_session_config',
  'litert_lm_conversation_delete',
  'litert_lm_conversation_wait_until_done',
  'litert_lm_engine_create',
  'litert_lm_engine_delete',
  'litert_lm_engine_settings_create_from_raw_file_descriptor',
  'litert_lm_engine_settings_delete',
  'litert_lm_engine_settings_set_single_threaded_execution',
  'litert_lm_orot_conversation_create_strict',
  'litert_lm_orot_conversation_send_verified_stop_stream_v2',
  'litert_lm_session_config_create',
  'litert_lm_session_config_delete',
  'litert_lm_session_config_set_max_output_tokens',
  'litert_lm_stream_chunk_get_error',
  'litert_lm_stream_chunk_get_text',
  'litert_lm_stream_chunk_is_final',
]);
const pairedSlices = ['ios-arm64', 'ios-arm64-simulator'];
const frameworkRoot = (name) => `${name}.xcframework`;
const binaryPath = (name, slice) => `${frameworkRoot(name)}/${slice}/${name}.framework/${name}`;
const exactSet = (values, expected) =>
  Array.isArray(values) &&
  values.length === expected.length &&
  new Set(values).size === values.length &&
  expected.every((value) => values.includes(value));
const digest = /^[a-f0-9]{64}$/;
function requireProof(condition, reason) {
  if (!condition) throw new Error(reason);
}

export function verifyModelFreeRuntimeRegistration(manifest) {
  requireProof(
    manifest &&
      manifest.upstream === upstream &&
      manifest.profile === 'paired-cpu-verified-stop-v2' &&
      manifest.appMinimum === '17.0' &&
      manifest.defaultEnabled === false,
    'Unexpected runtime provenance, profile, or app target boundary',
  );
  const roots = frameworks.map(frameworkRoot);
  requireProof(
    exactSet(manifest.link, roots) &&
      exactSet(manifest.embed, roots) &&
      manifest.linkageModule === 'OrotLiteRTVerifiedLinkage' &&
      manifest.proofDefine === 'OROT_LITERT_PAIRED_CPU_V2_LINKED',
    'Runtime must link and embed the exact pair and declaration module',
  );
  requireProof(
    Array.isArray(manifest.slices) && manifest.slices.length === 4,
    'Expected four runtime slices',
  );
  const records = new Map();
  for (const name of frameworks) {
    for (const slice of pairedSlices) {
      const path = binaryPath(name, slice);
      const entries = manifest.slices.filter((record) => record?.path === path);
      requireProof(entries.length === 1, 'Missing or duplicate exact runtime slice');
      const [entry] = entries;
      requireProof(
        entry.arch === 'arm64' &&
          entry.platform === (slice.endsWith('simulator') ? 'IOSSIMULATOR' : 'IOS') &&
          entry.minimum === (name === 'OrotLiteRTLM' ? '17.0' : '15.0') &&
          entry.installName === `@rpath/${name}.framework/${name}` &&
          typeof entry.sha256 === 'string' &&
          digest.test(entry.sha256),
        'Unexpected or unverified runtime slice identity',
      );
      if (name === 'OrotLiteRTLM')
        requireProof(
          exactSet(entry.ownedSymbols, runtimeSymbols) && reservedDependency(entry.dependencies),
          'Runtime lacks the exact owned V2 ABI or paired dependency',
        );
      records.set(path, entry.sha256);
    }
  }
  return records;
}

function reservedDependency(dependencies) {
  const auxiliary = '@rpath/GemmaModelConstraintProvider.framework/GemmaModelConstraintProvider';
  return (
    Array.isArray(dependencies) &&
    dependencies.filter((value) => value === auxiliary).length === 1 &&
    dependencies.every(
      (value) =>
        value === auxiliary ||
        (typeof value === 'string' &&
          (value.startsWith('/usr/lib/') || value.startsWith('/System/Library/Frameworks/'))),
    )
  );
}

/** Verify a disposable unsigned staging directory, not a distribution product.
 * Fixed names only; includes no models, tools, app resources or symlinks. */
export async function verifyModelFreeRuntimeStage(root, manifest) {
  const records = verifyModelFreeRuntimeRegistration(manifest);
  const files = new Set(records.keys());
  for (const name of frameworks) {
    files.add(`${frameworkRoot(name)}/Info.plist`);
    for (const slice of pairedSlices) {
      files.add(`${frameworkRoot(name)}/${slice}/${name}.framework/Info.plist`);
    }
  }
  const directories = new Set(['']);
  for (const file of files) {
    const segments = file.split('/');
    for (let i = 1; i < segments.length; i++) directories.add(segments.slice(0, i).join('/'));
  }
  const visited = new Set();

  function scan(relative) {
    const target = join(root, relative);
    const stat = lstatSync(target);
    requireProof(!stat.isSymbolicLink(), 'Linked path in runtime stage');
    if (stat.isDirectory() && directories.has(relative)) {
      for (const name of readdirSync(target)) scan(relative ? `${relative}/${name}` : name);
      return;
    }
    requireProof(stat.isFile() && files.has(relative), 'Unexpected path in closed runtime stage');
    visited.add(relative);
  }
  scan('');
  requireProof(visited.size === files.size, 'Runtime stage incomplete');
  // Verify fixed runtime binaries only, after the complete path inventory.
  for (const [relative, expected] of records) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(root, relative))) hash.update(chunk);
    requireProof(hash.digest('hex') === expected, 'Changed runtime bytes');
  }
}

// Keep inspection in Apple tools, not inferred from path names or receipt JSON.
export function verifyObservedMachOSlices(stage, manifest, run) {
  verifyModelFreeRuntimeRegistration(manifest);
  for (const expected of manifest.slices) {
    const binary = resolve(stage, expected.path);
    const architecture = run('lipo', ['-archs', binary]).trim().split(/\s+/);
    const build = run('vtool', ['-show-build', binary]);
    const platform = [...build.matchAll(/^\s*platform\s+(\S+)\s*$/gm)].map((row) => row[1]);
    const minimum = [...build.matchAll(/^\s*minos\s+(\S+)\s*$/gm)].map((row) => row[1]);
    const installNames = run('otool', ['-D', binary])
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.trim());
    requireProof(
      exactSet(architecture, [expected.arch]) &&
        exactSet(platform, [expected.platform]) &&
        exactSet(minimum, [expected.minimum]) &&
        exactSet(installNames, [expected.installName]),
      'Apple tools observed different architecture, deployment target, or image identity',
    );
    if (expected.path.startsWith('OrotLiteRTLM.xcframework/')) {
      const exported = new Set(
        run('nm', ['-gUj', binary])
          .split('\n')
          .map((line) => line.trim().replace(/^_/, '')),
      );
      const dependencies = run('otool', ['-L', binary])
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(/\s+/)[0])
        .filter((name) => name !== expected.installName);
      requireProof(
        runtimeSymbols.every((name) => exported.has(name)) &&
          exactSet(dependencies, expected.dependencies) &&
          reservedDependency(dependencies),
        'Apple tools could not reproduce the claimed owned symbols or dependencies',
      );
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , stage, manifestPath, ...rest] = process.argv;
  if (!stage || !manifestPath || rest.length)
    throw new Error(
      'Usage: node model-free-ios-runtime-preflight.mjs <untouched-runtime-stage> <inspection.json>',
    );
  if (process.platform !== 'darwin')
    throw new Error('Actual runtime inspection requires Apple SDK tools');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  await verifyModelFreeRuntimeStage(stage, manifest);
  verifyObservedMachOSlices(stage, manifest, (tool, args) =>
    execFileSync('/usr/bin/xcrun', [tool, ...args], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 60_000,
    }),
  );
}
