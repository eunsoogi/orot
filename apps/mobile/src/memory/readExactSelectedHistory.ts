import type {
  ManualHistoryScreenRepository,
  ManualHistoryScreenDraft,
  ManualHistoryCorrectionReceiptCapture,
  ManualHistorySelectedCorrectionAdmission,
  ManualHistorySelectedProof,
} from '../manualHistory/types';

/** A raw lineage is never paint authority for a certified recent selection. */
export async function readExactSelectedHistory(
  repository: ManualHistoryScreenRepository,
  id: string,
  current: () => boolean,
  proof?: ManualHistorySelectedProof,
) {
  const owns = () => current() && repository.currentOwner?.() === true;
  if (!current() || repository.currentOwner?.() === false) return;
  if (proof && (!owns() || !(await proof(owns)) || !owns())) return;
  const versions = await (repository.currentOwner
    ? repository.history(id, owns)
    : repository.history(id));
  if (!current() || repository.currentOwner?.() === false) return;
  if (proof && (!owns() || !(await proof(owns)) || !owns())) return;
  return versions;
}

export async function correctExactSelectedHistory(
  repository: ManualHistoryScreenRepository,
  id: string,
  input: ManualHistoryScreenDraft,
  current: () => boolean,
  capture?: ManualHistoryCorrectionReceiptCapture,
  admit?: ManualHistorySelectedCorrectionAdmission,
) {
  const memoryId = (value: string) => 'manual-history:' + value;
  if (!capture && !admit) {
    const saved = await repository.correct(id, input);
    return { id: memoryId(saved.id) };
  }
  if (!capture || !admit)
    throw new Error('The correction owner is incomplete.');
  let receipt: object | undefined;
  const saved = await repository.correct(
    id,
    input,
    async (tx, successor) => {
      try {
        receipt = await capture(tx, memoryId(successor), current);
      } catch {
        // Authorization ran before insert. Presentation capture is optional.
      }
    },
    tx => admit(tx, memoryId(id), current),
  );
  return { id: memoryId(saved.id), receipt };
}
