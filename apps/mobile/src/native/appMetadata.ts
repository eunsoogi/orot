import { optionalNativeModule } from './requireNativeModule';

/** Read on demand, without caching native metadata or catching getter failures. */
export function readNativeAppVersion(): string | undefined {
  return optionalNativeModule<{ readonly version?: string }>('OrotAppMetadata')
    ?.version;
}
