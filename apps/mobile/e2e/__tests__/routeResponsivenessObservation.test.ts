import { NativeModules } from 'react-native';
import { startRouteResponsivenessObservation } from '../routeResponsivenessObservation';
import { selectTestRoute } from '../testRoute';

const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { resolve } = require('node:path') as {
  resolve(...parts: string[]): string;
};
declare const __dirname: string;
const mobile = (path: string) =>
  readFileSync(resolve(__dirname, '../..', path), 'utf8');

const observer = {
  arm: jest.fn(),
  recordWriter: jest.fn(),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};
const lookup = jest.fn(() => observer);

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(NativeModules, 'OrotRouteResponsiveness', {
    configurable: true,
    get: lookup,
  });
});
afterEach(() => {
  delete (NativeModules as Record<string, unknown>).OrotRouteResponsiveness;
});

test.each([{}, { OROT_TEST_ROUTE_WRITER: 'YES' }])(
  'never looks up the observer or writes without the explicit opt-in %j',
  settings => {
    const write = jest.fn();
    startRouteResponsivenessObservation(settings, write, jest.fn())();
    expect(lookup).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  },
);

test('arms without a writer subscription when only observation is enabled', () => {
  const settings = { OROT_TEST_ROUTE_RESPONSIVENESS: 'YES' };
  startRouteResponsivenessObservation(settings, jest.fn(), jest.fn())();
  expect(observer.arm).toHaveBeenCalledTimes(1);
  expect(observer.addListener.mock.calls).toEqual([['routeReceipt']]);
});

test('the scenario is explicit and ordinary builds exclude the observer', () => {
  expect(selectTestRoute({})).toBe('core');
  expect(selectTestRoute({ OROT_TEST_SCENARIO: 'route-responsiveness' })).toBe(
    'route-responsiveness',
  );
  // The shipping entry never reaches the test bundle, and every native file of
  // the observer compiles to nothing without the test-product flag.
  expect(mobile('index.js')).not.toMatch(/e2e/);
  for (const file of [
    'RouteResponsivenessObservation.swift',
    'RouteResponsivenessObserver.swift',
    'RouteResponsivenessProbe.swift',
    'RouteResponsivenessObservation.m',
  ]) {
    const source = mobile(`ios/OrotMobile/${file}`).trim();
    expect(source).toMatch(/^#if OROT_TESTS\n/);
    expect(source).toMatch(/\n#endif$/);
    expect(source.match(/#if|#else/g)).toHaveLength(1);
  }
  expect(mobile('ios/OrotMobile/RouteResponsivenessObservation.swift')).toMatch(
    /"OROT_TEST_ROUTE_RESPONSIVENESS"\) == "YES"/,
  );
});
