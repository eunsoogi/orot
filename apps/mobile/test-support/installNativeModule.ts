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
  let undo: (() => void) | undefined;
  function restore() {
    undo?.();
    undo = undefined;
  }
  function replace(value: unknown) {
    restore();
    undo = installNativeModule(name, value);
  }
  afterEach(restore);
  return Object.assign(replace, { restore });
}
