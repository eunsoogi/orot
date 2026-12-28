import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

/** Save the app's own log after a failed test. The time limit keeps it from replacing the test result. */
export function collectIosTestAppLog(udid, path, { elapsedMs, permissionProbe, timeout }) {
  const diagnostic = spawnSync(
    'xcrun',
    [
      'simctl',
      'spawn',
      udid,
      'log',
      'show',
      '--style',
      'compact',
      '--last',
      permissionProbe ? `${Math.ceil(elapsedMs / 1000) + 15}s` : '5m',
      '--predicate',
      permissionProbe ??
        'process == "Orot" AND (subsystem == "com.facebook.react.log" OR eventMessage CONTAINS "OROT_SPEECH")',
    ],
    { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 },
  );
  writeFileSync(
    path,
    [
      diagnostic.stdout ?? '',
      diagnostic.stderr ?? '',
      diagnostic.error ? 'Diagnostic unavailable: ' + String(diagnostic.error) : '',
    ].join('\n'),
  );
}
