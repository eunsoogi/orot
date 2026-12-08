import type { TranslationKey } from '../i18n';

/** An in-app restore the stored-records screen can offer before Apple's
 * device restore guidance, such as restoring from an Orot iCloud backup.
 * `run` resolves after the restored records are in place; the screen then
 * checks storage again. It rejects to stay on the screen. */
export interface StoredDataRestore {
  readonly title: TranslationKey;
  readonly body: TranslationKey;
  readonly action: TranslationKey;
  run(): Promise<void>;
}

/** The single connection point for an in-app restore. Until one is
 * available the screen offers only the iCloud device restore guidance. */
export function availableStoredDataRestore(): StoredDataRestore | undefined {
  return undefined;
}
