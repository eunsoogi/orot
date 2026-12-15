import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// Copy the shipping readback with one test-only line: `.m4a` files always read as excluded,
// so the store's own clear, settle and verify run against a flag that never clears. The
// shipping source stays unchanged. The marker must match exactly once or the copy fails.
const [output] = process.argv.slice(2);
assert.ok(output, 'usage: extract-recording-backup-stuck-host.mjs <output.swift>');
const source = readFileSync('apps/mobile/ios/OrotMobile/RecordingBackupEligibility.swift', 'utf8');
const marker = '    private static func isExcluded(_ url: URL) throws -> Bool {\n';
assert.equal(source.split(marker).length, 2, 'readback marker must appear exactly once');
const forced = '        if url.pathExtension == "m4a" { return true } // host test only\n';
writeFileSync(output, source.replace(marker, marker + forced));
