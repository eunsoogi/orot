import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { observeCapturedToolSource } from '../toolSourceCaptureDiagnostic';
import { RetainedSourceInvalidError } from '../retainedSourceError';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

test.each([
  ['The generated source identity is invalid.', 'tool_generated_identity'],
  [
    'The generated summary has incomplete input lineage.',
    'tool_generated_lineage',
  ],
  ['private unknown text', 'other'],
  ['The generated source identity is invalid. private suffix', 'other'],
  ['__proto__', 'other'],
])('emits only the exact closed category for %s', (message, code) => {
  const report = jest.fn();
  setDiagnostics({ report });
  const error = new RetainedSourceInvalidError(message);
  expect(() =>
    observeCapturedToolSource('personal_record', () => {
      throw error;
    }),
  ).toThrow(error);
  expect(report.mock.calls).toEqual([
    ['storage', 'tool_capture_personal', code],
  ]);
});

test.each([
  ['personal_record', 'tool_capture_personal'],
  ['reviewed_memory', 'tool_capture_memory'],
  ['generated_artifact', 'tool_capture_generated'],
  ['external_medical', 'tool_capture_external'],
] as const)(
  'uses the fixed %s kind without reading source identifiers',
  (kind, stage) => {
    const report = jest.fn();
    setDiagnostics({ report });
    const error = new Error('private value');
    expect(() =>
      observeCapturedToolSource(kind, () => {
        throw error;
      }),
    ).toThrow(error);
    expect(report.mock.calls).toEqual([['storage', stage, 'other']]);
  },
);

test('success is silent and a throwing diagnostic sink preserves the original error', () => {
  const report = jest.fn(() => {
    throw new Error('sink');
  });
  setDiagnostics({ report });
  const value = { private: 'synthetic data' };
  expect(observeCapturedToolSource('personal_record', () => value)).toBe(value);
  expect(report).not.toHaveBeenCalled();
  const error = new Error('private error');
  expect(() =>
    observeCapturedToolSource('personal_record', () => {
      throw error;
    }),
  ).toThrow(error);
});
