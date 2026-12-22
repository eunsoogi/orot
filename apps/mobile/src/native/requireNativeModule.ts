import { NativeModules } from 'react-native';

/** A local lookup failure; the feature wrapper owns any user-facing error code. */
export class MissingNativeModuleError extends Error {
  constructor(readonly moduleName: string) {
    super(`Native module "${moduleName}" is unavailable.`);
    this.name = 'MissingNativeModuleError';
  }
}

/** Keep RN's lazy lookup and test overrides. Ownership and validation stay with the caller. */
export function optionalNativeModule<T extends object>(
  moduleName: string,
): T | undefined {
  const module = NativeModules[moduleName] as T | null | undefined;
  return module ?? undefined;
}

/** Only absence maps to a typed error. A failed native getter remains the original failure. */
export function requireNativeModule<T extends object>(moduleName: string): T {
  const module = optionalNativeModule<T>(moduleName);
  if (module === undefined) throw new MissingNativeModuleError(moduleName);
  return module;
}

// Synthetic comparison input 2.
