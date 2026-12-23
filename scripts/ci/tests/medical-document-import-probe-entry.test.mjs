import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const requireFromRepository = createRequire(join(repositoryRoot, 'package.json'));
const selectEntryRoute = requireFromRepository(
  './apps/mobile/e2e/selectEntryRoute.js',
).selectEntryRoute;
const router = readFileSync(join(repositoryRoot, 'apps/mobile/e2e/e2eRouterEntry.tsx'), 'utf8');
const probeEntry = readFileSync(
  join(repositoryRoot, 'apps/mobile/e2e/medicalDocumentImportProbeEntry.tsx'),
  'utf8',
);

test('routes the medical document journey through the production App', () => {
  assert.equal(
    selectEntryRoute({ OROT_E2E_PROBE: 'medical-document-import' }),
    'medical-document-import',
  );
  assert.ok(router.includes("case 'medical-document-import':"));
  assert.ok(router.includes("require('./medicalDocumentImportProbeEntry')"));
  assert.match(probeEntry, /import App from '\.\.\/App';/u);
  // The real App must wait for both encrypted synthetic prerequisites; neither failure may bypass the gate.
  assert.match(probeEntry, /useState<'loading' \| 'ready' \| 'error'>\('loading'\)/u);
  assert.match(
    probeEntry,
    /prepareSentPhotoProvider\(settings\)\s*\.then\(\(\) =>\s*prepareMedicalDocumentPhotoAppearance\(settings, appearanceStore\),?\s*\)\s*\.then\(\(\) => prepareSavedDocumentNavigation\(settings, openLocalStorage\)\)\s*\.then\(\s*\(\) => \{\s*if \(active\) setState\('ready'\);\s*\},\s*\(\) => \{\s*if \(active\) setState\('error'\);/u,
  );
  // UI tests end their wait on this marker, so the failure keeps both its identifier and its label.
  assert.match(
    probeEntry,
    /if \(state === 'error'\)\s*return \(\s*<Text testID="medical-document-fixture-state">\s*Photo journey appearance setup failed\s*<\/Text>/u,
  );
  assert.match(probeEntry, /return state === 'ready' \? <App \/> : null;/u);
});

test('selects the isolated picker recovery entry only when requested', () => {
  assert.equal(
    selectEntryRoute({ OROT_E2E_PROBE: 'medical-document-picker-recovery' }),
    'medical-document-picker-recovery',
  );
  assert.equal(selectEntryRoute({}), 'storage');
  assert.ok(router.includes("require('./medicalDocumentPickerRecoveryProbeEntry')"));
});
