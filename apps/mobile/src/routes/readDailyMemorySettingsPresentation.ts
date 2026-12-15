import { t } from '../i18n';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';

type Ports = typeof import('../memory/openSavedGeneratedReportReferences');
export type DailyMemorySettingsStorage = Awaited<
  ReturnType<Ports['openSavedGeneratedReportReferences']>
>;
export const openDailyMemoryReferences = () =>
  (
    require('../memory/openSavedGeneratedReportReferences') as Ports
  ).openSavedGeneratedReportReferences();

/** From initial native admission through the exact currently owned read. */
export async function readDailyMemorySettingsPresentation(
  current: () => boolean,
) {
  const confirmProtection = bindLocalProtectedDataGeneration();
  if (!confirmProtection || !(await confirmProtection()) || !current())
    throw new Error('Daily Memory read protection unavailable.');
  const store = await openDailyMemoryReferences();
  if (!current()) return;
  const readCurrent = () => current() && store.isCurrentDatabase?.() !== false;
  if (!readCurrent()) throw new Error('Daily Memory read owner retired.');
  const snapshot = await store.readAutomaticDailyReportMemorySettings(
    readCurrent,
    undefined,
    confirmProtection,
  );
  if (!current()) return;
  if (
    (!snapshot?.presentationVerified && !(await confirmProtection())) ||
    !readCurrent()
  )
    throw new Error('Daily Memory read owner retired.');
  if (!snapshot) throw new Error('Daily Memory value unavailable.');
  // Recovery confirms the stored preference but does not reopen its writer.
  return { store, snapshot, confirmProtection, current: readCurrent };
}

export type DailyMemorySettingsState =
  | { kind: 'loading' | 'error'; retryable?: true }
  | { kind: 'ready' | 'writing' | 'view-only'; enabled: boolean }
  | { kind: 'write-error'; enabled: boolean }
  | { kind: 'unverified-disable'; enabled: true };

export function dailyMemorySettingsStatus(state: DailyMemorySettingsState) {
  if (state.kind === 'loading') return t('settings.automaticMemory.checking');
  if (state.kind === 'view-only')
    return t('settings.dailyReportMemory.viewOnly');
  if (
    state.kind === 'unverified-disable' ||
    (state.kind === 'write-error' && state.enabled)
  )
    return t('settings.automaticMemory.disableError');
  if (state.kind === 'write-error' || state.kind === 'error')
    return t('settings.automaticMemory.unavailable');
  return undefined;
}

export function dailyMemoryControlProps(
  state: DailyMemorySettingsState,
  owned: boolean,
  refresh?: () => void,
) {
  const retryable = state.kind === 'error' && state.retryable;
  return {
    title: t('settings.dailyReportMemory.title'),
    description: [
      t('settings.dailyReportMemory.description'),
      t('settings.dailyReportMemory.retention'),
    ],
    testID: 'settings-daily-report-memory',
    value: owned && 'enabled' in state ? state.enabled : undefined,
    disabled:
      !retryable &&
      (!('enabled' in state) ||
        state.kind === 'writing' ||
        state.kind === 'view-only'),
    onRecover: retryable ? refresh : undefined,
    status: owned
      ? dailyMemorySettingsStatus(state)
      : t('settings.automaticMemory.unavailable'),
    unverified: state.kind === 'unverified-disable',
    error:
      state.kind === 'error' ||
      state.kind === 'write-error' ||
      state.kind === 'unverified-disable',
  };
}
