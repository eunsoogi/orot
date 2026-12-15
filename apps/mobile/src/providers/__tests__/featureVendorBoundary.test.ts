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
import { featureVendorAllowlist } from '../testSupport/featureVendorAllowlist';

/**
 * Feature code reaches models through `@orot/model-runtime` and the adapters under
 * `src/providers`. This check fails when a feature file outside that folder imports
 * a vendor adapter or compares a vendor provider id without an allowlist entry, and
 * when an entry no longer matches, so the list only shrinks as paths migrate.
 */
const sourceRoot = join(__dirname, '..', '..');
const skippedDirectories = new Set([
  '__fixtures__',
  '__tests__',
  'testing',
  'testSupport',
]);
const vendorImport =
  /from\s+'(?:@orot\/provider-(?:openai|apple)|(?:\.\.?\/)+(?:\w+\/)*providers\/(?:openai|apple|openaiNativeEvent|directPhotoPort|selection\/(?:chatGPTServices|privateCloudCompute)|apiKey\/(?:anthropic|gemini)\w*)(?:\/\w+)?)'/;
const vendorProviderId =
  /\bAPPLE_(?:PCC_)?PROVIDER_ID\b|'(?:chatgpt-plan:|openai-api-decisions|anthropic-api|gemini-api|apple-foundation-models|apple-private-cloud-compute)'/;

function featureSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return skippedDirectories.has(entry.name) ||
        relative(sourceRoot, path) === 'providers'
        ? []
        : featureSources(path);
    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !/TestSupport\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

function vendorDependentFeatureFiles() {
  return featureSources(sourceRoot)
    .filter(path => {
      const source = readFileSync(path, 'utf8');
      return vendorImport.test(source) || vendorProviderId.test(source);
    })
    .map(path => relative(sourceRoot, path))
    .sort();
}

describe('feature code vendor boundary', () => {
  it('names every vendor-dependent feature file with a reason', () => {
    expect(vendorDependentFeatureFiles()).toEqual(
      Object.keys(featureVendorAllowlist).sort(),
    );
  });

  it('gives each remaining entry a kind and an explanation', () => {
    for (const entry of Object.values(featureVendorAllowlist)) {
      expect(['policy', 'pending']).toContain(entry.kind);
      expect(entry.reason.trim().length).toBeGreaterThan(20);
    }
  });

  it('detects a new vendor import or provider id comparison in feature code', () => {
    expect(
      vendorImport.test("import { x } from '@orot/provider-openai';"),
    ).toBe(true);
    expect(
      vendorImport.test(
        "import { x } from '../../providers/apple/dailyRequestBinding';",
      ),
    ).toBe(true);
    expect(vendorImport.test("import { x } from '@orot/model-runtime';")).toBe(
      false,
    );
    expect(vendorProviderId.test('id === APPLE_PCC_PROVIDER_ID')).toBe(true);
    expect(vendorProviderId.test("id.startsWith('chatgpt-plan:')")).toBe(true);
    expect(vendorProviderId.test('isOnDeviceAppDataProvider(id)')).toBe(false);
  });
});
