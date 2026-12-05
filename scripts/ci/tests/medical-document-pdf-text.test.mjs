import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// PDFKit and Vision exist only on Apple platforms, so the Linux policy runner skips this
// host check. On macOS it compiles the production extractor with a synthetic-PDF control.
test(
  'medical document PDF extraction OCRs image-only pages and refuses unread pages',
  { skip: process.platform !== 'darwin', timeout: 600000 },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-medical-pdf-text-'));
    try {
      const binary = join(directory, 'control');
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-parse-as-library',
          '-warnings-as-errors',
          'apps/mobile/ios/OrotMobile/MedicalDocumentTextExtractor.swift',
          'apps/mobile/ios/OrotMobile/MedicalDocumentTextRecognition.swift',
          'scripts/ci/tests/fixtures/medical-document-pdf-text-control.swift',
          '-o',
          binary,
        ],
        { timeout: 180000 },
      );
      // The first Vision request on a host may compile its recognition model, which took
      // about two minutes locally; later runs take well under a minute.
      const output = execFileSync(binary, [], {
        encoding: 'utf8',
        timeout: 300000,
      });
      assert.match(output, /medical-document-pdf-text-controls-pass/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
