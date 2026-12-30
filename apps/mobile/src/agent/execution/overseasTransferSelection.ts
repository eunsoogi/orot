import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { withdrawalUnfinished } from '../../storage/withdrawalMarks';

/** The stored choice alone. It allows no transfer while a withdrawal is unfinished. */
export const overseasTransferStored = async () =>
  (await unifiedConsentChoicesStore.read()).overseasTransfer;

/**
 * Whether the person selected the overseas transfer row for the current notice, and no
 * withdrawal of either consent was left unfinished, also before a relaunch.
 * Every decision that lets data leave the device under a transfer consent asks this
 * and the consent of the feature itself. It names no service and no place where a
 * model runs. A failed read rejects, and the asking decision then refuses.
 */
export const overseasTransferSelected = async () =>
  (await overseasTransferStored()) &&
  !(await withdrawalUnfinished('overseas')) &&
  !(await withdrawalUnfinished('transfers'));

/** The row selected on a consent sheet: the same stored choice as in the settings. */
export const selectOverseasTransfer = () =>
  unifiedConsentChoicesStore.choose({ overseasTransfer: true });
