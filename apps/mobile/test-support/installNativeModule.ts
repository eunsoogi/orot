import { NativeModules } from 'react-native';

/** A bridge can be a lazy getter. Snapshot its descriptor without forcing it,
 * and restore absence separately from an own property holding undefined.
 * Nested installations unwind in reverse order. */
export function installNativeModule(name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(NativeModules, name);
  Object.defineProperty(NativeModules, name, {
    configurable: true,
    enumerable: previous?.enumerable ?? true,
    writable: true,
    value,
  });
  let restored = false;
  return () => {
    if (restored) return;
    if (previous) Object.defineProperty(NativeModules, name, previous);
    else Reflect.deleteProperty(NativeModules, name);
    restored = true;
  };
}

/** Register at suite scope for tests that replace the same bridge repeatedly.
 * A failed assertion must not leave the last replacement in the next test. */
export function mockNativeModulePerTest(name: string) {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    restore = undefined;
  });
  return (value: unknown) => {
    restore?.();
    restore = installNativeModule(name, value);
  };
}
