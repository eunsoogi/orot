import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';

/**
 * Whether the person selected the overseas transfer row for the current notice.
 * Every decision that lets data leave the device under a transfer consent asks this
 * and the consent of the feature itself. It names no service and no place where a
 * model runs. A failed read rejects, and the asking decision then refuses.
 */
export const overseasTransferSelected = async () =>
  (await unifiedConsentChoicesStore.read()).overseasTransfer;

/** The row selected on a consent sheet: the same stored choice as in the settings. */
export const selectOverseasTransfer = () =>
  unifiedConsentChoicesStore.choose({ overseasTransfer: true });
