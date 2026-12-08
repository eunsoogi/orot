#!/usr/bin/env node
// Keeps repository automation away from a paired iPhone's app data.
//
// `~/Library/Developer/CoreDevice/DeviceFS` is a live mount of the connected
// device's app containers, not a Mac cache: deleting under it makes CoreDevice
// delete the same files on the iPhone. Unpairing, `devicectl device copy to`
// and `--remove-existing-content` also change or detach device data. The
// procedure and the reasons are in docs/development.md ("실기기와 CoreDevice").
// This check covers tracked scripts, workflows and configuration only; cleanup
// done outside the repository must follow that document.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Files that may name the forbidden forms because they define or test this rule. */
export const ruleDefinitionFiles = new Set([
  'scripts/ci/verify-physical-device-data-safety.mjs',
  'scripts/ci/tests/physical-device-data-safety.test.mjs',
]);

// Executable or configuration text. Prose (Markdown) explains the rule and is
// not scanned.
const scannedFile =
  /\.(?:mjs|cjs|js|ts|sh|bash|zsh|rb|py|ya?ml|json)$|(?:^|\/)(?:Makefile|Podfile|Fastfile)$/;

const hazards = [
  {
    id: 'coredevice-path',
    reason: 'names the CoreDevice/DeviceFS mount of a paired device',
    pattern: /Developer\/CoreDevice|CoreDevice\/DeviceFS|\bDeviceFS\b/,
  },
  {
    id: 'devicectl-unpair',
    reason: 'unpairs a physical device',
    pattern: /\bdevicectl\b.*\bmanage\s+unpair\b/,
  },
  {
    id: 'devicectl-copy-to',
    reason: 'writes into a physical device app container',
    pattern: /\bdevicectl\b.*\bdevice\s+copy\s+to\b/,
  },
  {
    id: 'remove-existing-content',
    reason: 'replaces existing physical device app data',
    pattern: /--remove-existing-content\b/,
  },
];

/** Joins shell continuations and spreads argument arrays so that
 * `['devicectl', 'manage', 'unpair']` reads like the shell form. */
function commandText(text) {
  return text
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/["'`,[\]]/g, ' ').replace(/\s+/g, ' '));
}

/** Returns one finding per matching line of the given files. */
export function findPhysicalDeviceDataHazards(files) {
  const findings = [];
  for (const { path, text } of files) {
    if (ruleDefinitionFiles.has(path) || !scannedFile.test(path)) continue;
    commandText(text).forEach((line, index) => {
      for (const hazard of hazards) {
        if (hazard.pattern.test(line))
          findings.push({ path, line: index + 1, id: hazard.id, reason: hazard.reason });
      }
    });
  }
  return findings;
}

/** Tracked files of the working copy, read as text. */
export function trackedFiles(cwd = root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path && scannedFile.test(path) && !path.includes('node_modules/'))
    .map((path) => ({ path, text: readFileSync(resolve(cwd, path), 'utf8') }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = findPhysicalDeviceDataHazards(trackedFiles());
  for (const f of findings) console.error(`${f.path}:${f.line}: ${f.id}: ${f.reason}`);
  if (findings.length) {
    console.error('Physical device data safety check failed. See docs/development.md.');
    process.exit(1);
  }
  console.log('Physical device data safety check passed.');
}
