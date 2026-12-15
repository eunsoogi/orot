import { NativeModules } from 'react-native';
import {
  installNativeModule,
  mockNativeModulePerTest,
} from '../../../test-support/installNativeModule';

const name = 'SyntheticOptionalBridge';
const descriptor = () => Object.getOwnPropertyDescriptor(NativeModules, name);
const replace = mockNativeModulePerTest(name);

test('restores the exact descriptor without evaluating a lazy getter', () => {
  const get = jest.fn(() => {
    throw new Error('must not resolve');
  });
  const original = { configurable: true, enumerable: false, get };
  Object.defineProperty(NativeModules, name, original);
  try {
    const restore = installNativeModule(name, null);
    const nested = installNativeModule(name, undefined);
    expect(descriptor()?.value).toBeUndefined();
    nested();
    expect(descriptor()?.value).toBeNull();
    restore();
    nested();
    expect(descriptor()).toEqual({ ...original, set: undefined });
    expect(get).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(NativeModules, name);
  }
});

test('preserves an own undefined value and removes an originally absent bridge', () => {
  const outer = installNativeModule(name, undefined);
  try {
    const restore = installNativeModule(name, {});
    restore();
    expect(descriptor()).toMatchObject({ value: undefined, writable: true });
  } finally {
    outer();
  }
  expect(descriptor()).toBeUndefined();
});

test.each(['first', 'second'])(
  'starts the %s case with a clean bridge',
  label => {
    expect(descriptor()).toBeUndefined();
    replace({ label });
    replace({ label: label + '-again' });
    expect(NativeModules[name]).toEqual({ label: label + '-again' });
  },
);

test('early restoration can be followed by another replacement in the same case', () => {
  const original = installNativeModule(name, 'original');
  try {
    replace('temporary');
    replace.restore();
    expect(descriptor()?.value).toBe('original');
    replace(undefined);
    expect(descriptor()?.value).toBeUndefined();
    replace.restore();
    replace.restore();
    expect(descriptor()?.value).toBe('original');
  } finally {
    replace.restore();
    original();
  }
});
