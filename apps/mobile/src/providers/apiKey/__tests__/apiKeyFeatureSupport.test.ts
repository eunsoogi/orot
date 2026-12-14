import type { LanguageModelCapabilities } from '@orot/model-runtime';
import { unsupportedApiKeyFeatures } from '../apiKeyFeatureSupport';
import { apiKeyProviders } from '../apiKeyProviderRegistry';

// The mobile tsconfig has no Node types; Jest runs this test in Node.
declare const require: (specifier: string) => unknown;
declare const __dirname: string;

const { readdirSync, readFileSync, statSync } = require('node:fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
};
const { join, relative, sep } = require('node:path') as {
  join(...paths: string[]): string;
  relative(from: string, to: string): string;
  sep: string;
};

const textOnly: LanguageModelCapabilities = {
  inputTypes: ['text'],
  streaming: false,
  structuredOutput: true,
  toolCalling: true,
};

describe('derived API-key feature support', () => {
  it.each(apiKeyProviders.map(descriptor => [descriptor.id, descriptor]))(
    '%s lists only the features its capabilities cannot serve',
    (_id, descriptor) => {
      expect(descriptor.capabilities.streaming).toBe(true);
      expect(descriptor.unsupportedFeatures).toEqual([
        'voice',
        ...(descriptor.wire.search ? [] : ['publicWebSearch']),
      ]);
      expect(descriptor.unsupportedFeatures).toEqual(
        unsupportedApiKeyFeatures(descriptor.capabilities, descriptor.wire),
      );
    },
  );

  it('drops a feature once the capability exists', () => {
    expect(
      unsupportedApiKeyFeatures({
        ...textOnly,
        streaming: true,
        inputTypes: ['text', 'image'],
      }),
    ).toEqual(['voice', 'publicWebSearch']);
    expect(
      unsupportedApiKeyFeatures({ ...textOnly, structuredOutput: false }),
    ).toContain('calendarClassification');
  });
});

const sourceRoot = join(__dirname, '..', '..', '..');
const packagesRoot = join(sourceRoot, '..', '..', '..', 'packages');
const vendorBoundary = join(sourceRoot, 'providers', 'apiKey');

function productFiles(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      return ['__tests__', 'testSupport', 'node_modules', 'dist'].includes(name)
        ? []
        : productFiles(path);
    }
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Vendor ids, brand and product names, and every registry display string.
const vendorTerms = new RegExp(
  ['anthropic', 'claude', 'gemini']
    .concat(
      apiKeyProviders.flatMap(descriptor => [
        descriptor.id,
        descriptor.displayName,
        descriptor.subscriptionProduct,
        descriptor.recipient,
      ]),
    )
    .map(escape)
    .join('|'),
  'i',
);

describe('vendor identifier boundary', () => {
  it('keeps vendor names inside providers/apiKey, in the app and in packages', () => {
    const files = productFiles(sourceRoot)
      .filter(path => !path.startsWith(vendorBoundary + sep))
      .concat(productFiles(packagesRoot));
    expect(files.some(path => path.startsWith(packagesRoot + sep))).toBe(true);
    const offenders = files
      .filter(path => vendorTerms.test(readFileSync(path, 'utf8')))
      .map(path => relative(sourceRoot, path));

    expect(offenders).toEqual([]);
  });
});
