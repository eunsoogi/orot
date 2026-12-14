import { optionalNativeModule } from './requireNativeModule';

interface SettingsManagerModule {
  settings?: Record<string, unknown>;
  getConstants?(): { settings?: Record<string, unknown> };
}

export function optionalSettingsManagerModule() {
  return optionalNativeModule<SettingsManagerModule>('SettingsManager');
}
