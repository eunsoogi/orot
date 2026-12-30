import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

// PDFKit and Vision exist only on Apple platforms, so the Linux policy runner skips this check.
// The Swift host regressions job starts the same script on a Mac.
test(
  'medical document PDF extraction OCRs image-only pages and refuses unread pages',
  { skip: process.platform !== 'darwin', timeout: 600000 },
  () => {
    const output = execFileSync('scripts/tests/medical-document-pdf-text-host.sh', [], {
      encoding: 'utf8',
      timeout: 480000,
    });
    assert.match(output, /medical-document-pdf-text-controls-pass/);
  },
);
