import { featureVendorPending } from '../testSupport/featureVendorPending';
import { featureVendorPolicy } from '../testSupport/featureVendorPolicy';
import {
  isVendorModule,
  vendorDependencies,
  vendorReexports,
  type ReexportMap,
} from '../testSupport/featureVendorScan';

// The app's TS target is React Native; these narrow declarations describe Jest's host-only readback.
declare const __dirname: string;
type DirectoryEntry = { readonly name: string; isDirectory(): boolean };
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): readonly DirectoryEntry[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join, relative } = require('node:path') as {
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
};

/**
 * Feature code reaches models through `@orot/model-runtime` and the adapters under
 * `src/providers`. Every feature file outside that folder must have exactly the
 * vendor dependencies its allowlist entry records, so a new vendor import, a new
 * provider id reference or a new name from an already listed vendor module fails,
 * and an entry that no longer matches fails until it is removed.
 */
const sourceRoot = join(__dirname, '..', '..');
const skippedDirectories = new Set([
  '__fixtures__',
  '__tests__',
  'testing',
  'testSupport',
]);
const policyFiles = [
  'InferenceDisclosureModalPanel.tsx',
  'appDataModelAllowlist.ts',
  'directPhotoConsentScope.ts',
  'prepareJointCalendarReview.ts',
  'settingsConsentCatalog.ts',
  'settingsConsentCredential.ts',
  'settingsConsentRecipient.ts',
  'useModelSettingsReview.ts',
].map(name => `agent/execution/${name}`);

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return skippedDirectories.has(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !/TestSupport\.tsx?$/.test(entry.name)
      ? [relative(sourceRoot, path)]
      : [];
  });
}

const read = (file: string) => readFileSync(join(sourceRoot, file), 'utf8');
const moduleOf = (file: string) =>
  file.replace(/\.tsx?$/, '').replace(/\/index$/, '');

function providerReexports(files: readonly string[]): ReexportMap {
  const map = new Map<string, ReadonlySet<string>>();
  for (const file of files)
    if (file.startsWith('providers/') && !isVendorModule(moduleOf(file))) {
      const names = vendorReexports(file, read(file));
      if (names.size) map.set(moduleOf(file), names);
    }
  return map;
}

function featureDependencies() {
  const files = sources(sourceRoot);
  const reexports = providerReexports(files);
  const found: Record<string, string> = {};
  for (const file of files) {
    if (file.startsWith('providers/')) continue;
    const dependencies = vendorDependencies(file, read(file), reexports);
    if (dependencies.length) found[file] = dependencies.join(' ');
  }
  return found;
}

describe('feature code vendor boundary', () => {
  it('records the exact vendor dependencies of every feature file', () => {
    const recorded: Record<string, string> = {};
    for (const [file, [, dependencies]] of Object.entries({
      ...featureVendorPending,
      ...featureVendorPolicy,
    }))
      recorded[file] = dependencies;
    expect(featureDependencies()).toEqual(recorded);
  });

  it('keeps policy to the named consent and app-data files', () => {
    expect(Object.keys(featureVendorPolicy).sort()).toEqual(policyFiles);
    for (const file of Object.keys(featureVendorPending))
      expect(policyFiles).not.toContain(file);
  });

  it('uses the remote answer-memory list only for the answer-memory owner', () => {
    expect(
      sources(sourceRoot)
        .filter(file => /\bisRemoteAnswerMemoryProvider\b/.test(read(file)))
        .sort(),
    ).toEqual([
      'agent/execution/appDataModelAllowlist.ts',
      'aiFeatures/integration/conversationAnswerMemoryProviderOwner.ts',
    ]);
  });

  it('keeps the migrated steps out of the pending list', () => {
    // Stage 4 moved Calendar Decisions into src/providers/calendarDecisions.
    // Stage 5 moved encounter page dispatch and recording and voice selection
    // behind provider ports. Only selection and account resolution remains.
    const pending = Object.keys(featureVendorPending);
    expect(pending).toHaveLength(9);
    expect(
      pending.filter(file =>
        /^(calendarModelSettings|encounterReview|voiceSettings)\//.test(file),
      ),
    ).toEqual([]);
    expect(
      new Set(Object.values(featureVendorPending).map(([reason]) => reason)),
    ).toEqual(
      new Set([
        'Selection or account resolution; moves to the provider layer before the last step.',
      ]),
    );
  });

  it('explains every remaining entry', () => {
    for (const [reason, dependencies] of [
      ...Object.values(featureVendorPending),
      ...Object.values(featureVendorPolicy),
    ]) {
      expect(reason.trim().length).toBeGreaterThan(20);
      expect(dependencies.trim()).not.toBe('');
    }
  });
});
