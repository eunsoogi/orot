import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The shared date-selection sheet must show the app language even when the
// system language differs, so the host check runs under both system languages.
const systemLocales = [
  ['ko', 'ko_KR'],
  ['en', 'en_US'],
];

test('date selection sheet keeps civil dates, bounds and the app display language', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-date-selection-'));
  try {
    const executable = join(directory, 'check');
    execFileSync('swiftc', [
      'apps/mobile/ios/Navigation/FloatingTopActionGeometry.swift',
      'apps/mobile/ios/OrotMobile/DateSelectionSheetDate.swift',
      'apps/mobile/ios/OrotMobile/DateSelectionMonth.swift',
      'scripts/ci/tests/fixtures/ios-date-selection-sheet-control.swift',
      '-parse-as-library',
      '-o',
      executable,
    ]);
    for (const [language, locale] of systemLocales)
      execFileSync(executable, ['-AppleLanguages', `(${language})`, '-AppleLocale', locale]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
