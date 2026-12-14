import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { copyPinned, plist, samePathDirectory } from './ios-runtime-stage-files.mjs';

import {
  runtimeSymbols,
  verifyModelFreeRuntimeStage,
  verifyObservedMachOSlices,
} from '../ci/model-free-ios-runtime-preflight.mjs';

const names = ['OrotLiteRTLM', 'GemmaModelConstraintProvider'];
const slices = ['ios-arm64', 'ios-arm64-simulator'];
const pins = JSON.parse(
  readFileSync(new URL('../ci/local-medgemma-paired-runtime-pins.json', import.meta.url), 'utf8'),
);
const run = (tool, args) =>
  execFileSync('/usr/bin/xcrun', [tool, ...args], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 60_000,
  });

function stageImage(inputs, stage, name, slice) {
  const path = name + '.xcframework/' + slice + '/' + name + '.framework/' + name;
  const target = join(stage, path);
  const expected = pins.images[path];
  // Inputs are the normalized retained image files, not models or arbitrary archives.
  copyPinned(inputs, join(slice, name), expected, target, 64 * 1024 * 1024, true);
  const simulator = slice === 'ios-arm64-simulator';
  const minimum = name === 'OrotLiteRTLM' ? '17.0' : '15.0';
  writeFileSync(
    join(dirname(target), 'Info.plist'),
    plist({
      CFBundleIdentifier: 'org.orot.runtime.' + name,
      CFBundleExecutable: name,
      CFBundleName: name,
      CFBundlePackageType: 'FMWK',
      CFBundleVersion: '1',
      CFBundleShortVersionString: '1.0',
      MinimumOSVersion: minimum,
      CFBundleSupportedPlatforms: [simulator ? 'iPhoneSimulator' : 'iPhoneOS'],
    }),
    { flag: 'wx', mode: 0o600 },
  );
  const installName = '@rpath/' + name + '.framework/' + name;
  const dependencies = run('otool', ['-L', target])
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((dependency) => dependency !== installName);
  return {
    path,
    arch: 'arm64',
    platform: simulator ? 'IOSSIMULATOR' : 'IOS',
    minimum,
    installName,
    sha256: expected,
    dependencies,
    ...(name === 'OrotLiteRTLM' ? { ownedSymbols: runtimeSymbols } : {}),
  };
}

async function materialize(imagesRoot, headersRoot, parent) {
  const output = mkdtempSync(join(parent, 'orot-ios-runtime-dependency.'));
  try {
    const stage = join(output, 'frameworks');
    const headers = join(output, 'headers');
    for (const [relative, hash] of Object.entries(pins.headers)) {
      copyPinned(headersRoot, relative, hash, join(headers, relative), 256 * 1024);
    }
    const libraries = [];
    for (const name of names) {
      for (const slice of slices) libraries.push(stageImage(imagesRoot, stage, name, slice));
      writeFileSync(
        join(stage, name + '.xcframework', 'Info.plist'),
        plist({
          AvailableLibraries: slices.map((slice) => ({
            LibraryIdentifier: slice,
            LibraryPath: name + '.framework',
            SupportedArchitectures: ['arm64'],
            SupportedPlatform: 'ios',
            ...(slice.endsWith('simulator') ? { SupportedPlatformVariant: 'simulator' } : {}),
          })),
          CFBundlePackageType: 'XFWK',
          XCFrameworkFormatVersion: '1.0',
        }),
        { flag: 'wx', mode: 0o600 },
      );
    }
    const roots = names.map((name) => name + '.xcframework');
    const proof = {
      upstream: pins.upstream,
      profile: pins.profile,
      historicalAssemblyManifestSha256: pins.historicalAssemblyManifestSha256,
      appMinimum: '17.0',
      defaultEnabled: false,
      link: roots,
      embed: roots,
      linkageModule: 'OrotLiteRTVerifiedLinkage',
      proofDefine: 'OROT_LITERT_PAIRED_CPU_V2_LINKED',
      slices: libraries,
    };
    await verifyModelFreeRuntimeStage(stage, proof);
    verifyObservedMachOSlices(stage, proof, run);
    const inspection = join(output, 'inspection.json');
    writeFileSync(inspection, JSON.stringify(proof, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return {
      OROT_LITERT_RUNTIME_STAGE: stage,
      OROT_LITERT_RUNTIME_HEADERS: headers,
      OROT_LITERT_RUNTIME_INSPECTION: inspection,
    };
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}

const [images, headers, parent] = process.argv.slice(2);
if (process.argv.length !== 5 || !images || !headers || !parent) {
  throw new Error(
    'Usage: node scripts/release/stage-ios-local-runtime.mjs <normalized-images> <pinned-headers> <local-output-parent>',
  );
}
if (process.platform !== 'darwin')
  throw new Error('Apple tool inspection is required; no output was staged');
const result = await materialize(
  samePathDirectory(images),
  samePathDirectory(headers),
  samePathDirectory(parent),
);
console.log(JSON.stringify(result, null, 2));
