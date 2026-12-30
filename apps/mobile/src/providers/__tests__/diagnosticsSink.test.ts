import { NativeModules } from 'react-native';
import { readProviderDiagnosticsBridge } from '../diagnostics';

const original = Object.getOwnPropertyDescriptor(
  NativeModules,
  'OrotProviderDiagnostics',
);
const settings = NativeModules.SettingsManager;
const report = jest.fn();

afterEach(() => {
  if (original) {
    Object.defineProperty(NativeModules, 'OrotProviderDiagnostics', original);
  } else {
    delete NativeModules.OrotProviderDiagnostics;
  }
  NativeModules.SettingsManager = settings;
  report.mockClear();
});

test('strict default refuses a missing, disabled, or throwing module', () => {
  for (const bridge of [undefined, { report }, { enabled: false, report }]) {
    NativeModules.OrotProviderDiagnostics = bridge;
    readProviderDiagnosticsBridge()?.report('rag', 'validation', 'other');
    expect(readProviderDiagnosticsBridge()).toBeUndefined();
  }
  Object.defineProperty(NativeModules, 'OrotProviderDiagnostics', {
    configurable: true,
    get() {
      throw new Error('Synthetic missing bridge');
    },
  });
  expect(readProviderDiagnosticsBridge()).toBeUndefined();
  expect(report).not.toHaveBeenCalled();
});

test('strict default forwards identical closed tokens and preserves the native receiver', () => {
  const bridge = { enabled: true, report };
  NativeModules.OrotProviderDiagnostics = bridge;
  readProviderDiagnosticsBridge()?.report('rag', 'validation', 'other');
  expect(report.mock.calls).toEqual([['rag', 'validation', 'other']]);
  expect(report.mock.contexts).toEqual([bridge]);
});

test.each([
  'conversationKeyboardEnabled',
  'healthSyncPhaseTimingEnabled',
  'historyValidationCostEnabled',
  'derivedHeartRateShapeEnabled',
] as const)(
  '%s keeps its exact flag without activating the default scope',
  flag => {
    const bridge = { enabled: false, [flag]: true, report };
    NativeModules.OrotProviderDiagnostics = bridge;
    expect(readProviderDiagnosticsBridge()).toBeUndefined();
    expect(readProviderDiagnosticsBridge(flag)).toBe(bridge);
    bridge[flag] = false;
    readProviderDiagnosticsBridge(flag)?.report('rag', 'validation', 'other');
    expect(report).not.toHaveBeenCalled();
  },
);

test('cold trace needs the startup record, not a setting, and fails closed', () => {
  const bridge = { enabled: false, report };
  NativeModules.OrotProviderDiagnostics = bridge;
  // A setting of an earlier build does not switch on what this build lacks.
  NativeModules.SettingsManager = {
    getConstants: () => ({ settings: { OROT_COLD_OVERVIEW_TRACE: 'enabled' } }),
  };
  expect(readProviderDiagnosticsBridge('coldOverview')).toBeUndefined();
  NativeModules.SettingsManager = { settings: {} };
  const recording = { ...bridge, awaitFirstDisplay: jest.fn() };
  NativeModules.OrotProviderDiagnostics = recording;
  expect(readProviderDiagnosticsBridge('coldOverview')).toBe(recording);
  expect(readProviderDiagnosticsBridge()).toBeUndefined();
  delete NativeModules.OrotProviderDiagnostics;
  expect(readProviderDiagnosticsBridge('coldOverview')).toBeUndefined();
  expect(recording.awaitFirstDisplay).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});
