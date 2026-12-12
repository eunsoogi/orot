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
