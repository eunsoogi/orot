import { requireNativeModule } from './requireNativeModule';

interface TestControlModule {
  navigationSnapshot(): Promise<{ modalFirstLayout?: unknown }>;
}

/** Test-only native observation; a missing bridge remains a hard fixture failure. */
export function requireTestControlModule() {
  return requireNativeModule<TestControlModule>('OrotTestControl');
}
