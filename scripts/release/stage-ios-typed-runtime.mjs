import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyPinned, plist, readPinned, samePathDirectory } from './ios-runtime-stage-files.mjs';

const name = 'OrotLiteRTLM';
const binary = 'liborot_litert_lm_cpu_ios_typed_receiver_v2.dylib';
const slice = 'ios-arm64';
const header = 'c/orot_tool_receiver_v2.h';
const headerPin = '3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b';
const baseHeaders = [
  'CLiteRTLM/CLiteRTLM.h',
  ...[
    'api_export',
    'conversation',
    'embedding_engine',
    'engine',
    'error_reporter',
    'experimental',
    'model_info',
    'model_sync',
  ].map((file) => 'c/' + file + '.h'),
];
const upstream = '5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83';
const profile = 'llguidance-cpu-typed-receiver-v2';
const MiB = 1024 * 1024;

const fmt = (value) => JSON.stringify(value, null, 2) + '\n';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const makeFile = (path, data, executable = false) =>
  writeFileSync(path, data, { flag: 'wx', mode: executable ? 0o700 : 0o600 });
function need(condition, reason) {
  if (!condition) throw new Error(reason);
}

export function verifyLinkFootprint(image, map, linkRoot) {
  // Reject a mislabeled/non-runtime input before it can become a staged file.
  need(
    image.length >= 32 &&
      image.readUInt32LE(0) === 0xfeedfacf &&
      image.readUInt32LE(4) === 0x0100000c &&
      image.readUInt32LE(12) === 6,
    'Expected the arm64 native dynamic library',
  );
  const sections = map.indexOf('\n# Sections:\n');
  need(sections > 0 && sections <= 8 * MiB, 'Invalid or oversized link map preamble');
  const rows = map.subarray(0, sections).toString('utf8').split('\n');
  const objectList = rows.indexOf('# Object files:');
  need(
    objectList > 0 &&
      rows.slice(0, objectList).includes('# Arch: arm64') &&
      rows.slice(0, objectList).includes('# Path: ' + join(linkRoot, binary)) &&
      rows
        .slice(objectList + 1)
        .some(
          (row) =>
            row.match(/^\[\s*\d+\]\s+(\/.*)$/)?.[1] ===
            join(linkRoot, 'orot_typed_receiver_conversation_v2.o'),
        ),
    'Link map does not describe the same typed replay output',
  );
}

function stage(linkRoot, headersRoot, parent, imagePin, linkMapPin) {
  const pinned = JSON.parse(
    readFileSync(new URL('../ci/local-medgemma-paired-runtime-pins.json', import.meta.url), 'utf8'),
  );
  need(
    pinned.upstream === upstream &&
      Object.keys(pinned.headers ?? {}).length === baseHeaders.length &&
      baseHeaders.every((path) => Object.hasOwn(pinned.headers, path)),
    'Shared baseline header pin inventory drift',
  );
  const headerPins = { ...pinned.headers, [header]: headerPin };
  const image = readPinned(linkRoot, binary, imagePin, 64 * MiB);
  const map = readPinned(linkRoot, binary + '.linkmap', linkMapPin, 128 * MiB);
  verifyLinkFootprint(image, map, linkRoot);

  const root = mkdtempSync(join(parent, 'orot-ios-typed-runtime-candidate.'));
  try {
    const frameworks = join(root, 'frameworks');
    const compilerHeaders = join(root, 'headers');
    const bundle = join(frameworks, name + '.xcframework', slice, name + '.framework');
    mkdirSync(bundle, { recursive: true, mode: 0o700 });
    makeFile(join(bundle, name), image, true);
    for (const [path, pin] of Object.entries(headerPins)) {
      copyPinned(headersRoot, path, pin, join(compilerHeaders, path), 256 * 1024);
      if (path.startsWith('c/')) {
        copyPinned(compilerHeaders, path, pin, join(bundle, 'Headers', path), 256 * 1024);
      }
    }
    const info = plist({
      CFBundleIdentifier: 'com.orot.validation.litertlm',
      CFBundleExecutable: name,
      CFBundleName: name,
      CFBundlePackageType: 'FMWK',
      CFBundleVersion: '1',
      CFBundleShortVersionString: '1.0',
      MinimumOSVersion: '17.0',
      CFBundleSupportedPlatforms: ['iPhoneOS'],
    });
    makeFile(join(bundle, 'Info.plist'), info);
    makeFile(
      join(frameworks, name + '.xcframework', 'Info.plist'),
      plist({
        AvailableLibraries: [
          {
            LibraryIdentifier: slice,
            LibraryPath: name + '.framework',
            SupportedArchitectures: ['arm64'],
            SupportedPlatform: 'ios',
          },
        ],
        CFBundlePackageType: 'XFWK',
        XCFrameworkFormatVersion: '1.0',
      }),
    );
    // Real Mach-O load commands, install name, exported ABI and no companion.
    // The digest here authenticates transport only; archive reads its own approval catalog.
    const verifier = fileURLToPath(
      new URL('../ci/verify-ios-llguidance-link-proof.mjs', import.meta.url),
    );
    execFileSync(process.execPath, [verifier, frameworks, '--signed-typed-receiver-v2', imagePin], {
      stdio: ['ignore', 'ignore', 'inherit'],
      timeout: 90_000,
    });
    const candidate = join(root, 'unsigned-candidate.json');
    makeFile(
      candidate,
      fmt({
        schema: 1,
        state: 'unapproved-runtime-candidate',
        upstream,
        profile,
        platform: slice,
        minimumOS: '17.0',
        approvalGranted: false,
        imageSHA256: imagePin,
        plistSHA256: hash(info),
        typedHeaderSHA256: headerPin,
        linkMapSHA256: linkMapPin,
      }),
    );
    return {
      OROT_LITERT_RUNTIME_STAGE: frameworks,
      OROT_LITERT_RUNTIME_HEADERS: compilerHeaders,
      unsignedCandidateInspection: candidate,
    };
  } catch (error) {
    // Only the output directory uniquely created by this attempt belongs to this cleanup.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function main([linkRoot, headersRoot, parent, imagePin, linkMapPin, ...extra]) {
  need(
    process.platform === 'darwin' &&
      process.env.CI === undefined &&
      process.env.GITHUB_ACTIONS === undefined,
    'Typed iPhoneOS staging is an isolated local Apple operation, never CI',
  );
  need(
    !extra.length &&
      headersRoot &&
      parent &&
      /^\/private\/tmp\/orot-3102-typed-link\.[A-Za-z0-9]{6,24}$/.test(linkRoot ?? '') &&
      [imagePin, linkMapPin].every((value) => /^[a-f0-9]{64}$/.test(value ?? '')),
    'Expected an exact local replay directory and independent image/link map digests',
  );
  const staged = stage(
    samePathDirectory(linkRoot),
    samePathDirectory(headersRoot),
    samePathDirectory(parent),
    imagePin,
    linkMapPin,
  );
  process.stdout.write(fmt(staged));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
