import { NativeModules } from 'react-native';
import { formatStorageOpenDiagnostic } from './storageDiagnostics';

/** The storage diagnostics opt-in shared by startup failure probes. */
export function shouldLogStorageDiagnostics(): boolean {
  const settingsManager = (
    NativeModules as unknown as {
      SettingsManager?: {
        settings?: Record<string, unknown>;
        getConstants?: () => { settings?: Record<string, unknown> };
      };
    }
  ).SettingsManager;
  const settings =
    settingsManager?.settings ?? settingsManager?.getConstants?.().settings;
  return settings?.OROT_STORAGE_DIAGNOSTICS === 'enabled';
}

/** The smoke probe opts in; normal launches never log native initialization details. */
export function reportSecureDatabaseOpenFailure(error: unknown) {
  if (!shouldLogStorageDiagnostics()) return;
  console.error(
    'Encrypted storage open failed:',
    formatStorageOpenDiagnostic(error),
  );
}
