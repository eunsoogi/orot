import type { TranslationKey } from '../i18n';
import type { StoredDataRecovery } from '../storage/storedDataRecovery';

export type SectionCopy = { title: TranslationKey; body: TranslationKey };
/** What the screen says about each state. */
export const storedDataRecoveryCopy: Record<StoredDataRecovery, SectionCopy> = {
  'file-missing': {
    title: 'storageRecovery.fileMissing.title',
    body: 'storageRecovery.fileMissing.body',
  },
  'key-missing': {
    title: 'storageRecovery.keyMissing.title',
    body: 'storageRecovery.keyMissing.body',
  },
  partial: {
    title: 'storageRecovery.partial.title',
    body: 'storageRecovery.partial.body',
  },
};

/** What the person can do, in screen order. A restore of the device backup
 * comes back with the key only on the iPhone that made it, so a missing key
 * first asks about a move from another iPhone. */
export const deviceRestoreSteps = {
  first: {
    title: 'storageRecovery.check.title',
    body: 'storageRecovery.check.body',
  },
  second: {
    title: 'storageRecovery.restore.title',
    body: 'storageRecovery.restore.body',
  },
  warning: 'storageRecovery.warning',
} as const;
export const keyMissingSections = {
  first: {
    title: 'storageRecovery.keyMissing.moved.title',
    body: 'storageRecovery.keyMissing.moved.body',
  },
  second: {
    title: 'storageRecovery.keyMissing.sameDevice.title',
    body: 'storageRecovery.keyMissing.sameDevice.body',
  },
  warning: 'storageRecovery.keyMissing.warning',
} as const;
