import { NativeModules } from 'react-native';
import {
  MissingNativeModuleError,
  optionalNativeModule,
  requireNativeModule,
} from '../requireNativeModule';

const name = 'SyntheticNativeModuleAccessTest';
const original = Object.getOwnPropertyDescriptor(NativeModules, name);

afterEach(() => {
  if (original) Object.defineProperty(NativeModules, name, original);
  else delete NativeModules[name];
});

test('returns the exact native module without changing method receiver', () => {
  const first = {
    title: 'synthetic value',
    read() {
      return this.title;
    },
  };
  NativeModules[name] = first;
  expect(optionalNativeModule<typeof first>(name)).toBe(first);
  expect(requireNativeModule<typeof first>(name).read()).toBe(
    'synthetic value',
  );
  const replacement = { ...first, title: 'synthetic replacement' };
  NativeModules[name] = replacement;
  expect(requireNativeModule<typeof replacement>(name)).toBe(replacement);
});

test.each([undefined, null])(
  'treats %s as absence with the appropriate contract',
  missing => {
    NativeModules[name] = missing;
    expect(optionalNativeModule(name)).toBeUndefined();
    expect(() => requireNativeModule(name)).toThrow(MissingNativeModuleError);
    try {
      requireNativeModule(name);
    } catch (error) {
      expect(error).toMatchObject({ moduleName: name });
      expect((error as Error).message).toContain(name);
    }
  },
);

test('does not mistake a throwing lazy bridge getter for a missing module', () => {
  const failure = new Error('synthetic bridge initialization error');
  const getter = jest.fn(() => {
    throw failure;
  });
  Object.defineProperty(NativeModules, name, {
    configurable: true,
    get: getter,
  });
  expect(() => optionalNativeModule(name)).toThrow(failure);
  expect(() => requireNativeModule(name)).toThrow(failure);
  expect(getter).toHaveBeenCalledTimes(2);
});
