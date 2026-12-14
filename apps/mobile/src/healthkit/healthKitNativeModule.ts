import { optionalNativeModule } from '../native/requireNativeModule';

/** Preserve lazy lookup for feature callers; consent and payload validation stay in those callers. */
export function optionalHealthKitNativeModule<T extends object>():
  T | undefined {
  return optionalNativeModule<T>('HealthKitModule');
}
