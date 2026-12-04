import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** One explicit archive tap; a data clear or deletion cancels an old save. */
export function captureArchivedReportBookmarkProtection() {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const clear = subscribeLocalDataClear(abort);
  const deleted = subscribeLocalSourceDeletion(abort);
  return {
    current: () => !controller.signal.aborted,
    // Lock or lifecycle does not cancel an explicit tap; only clear/deletion does.
    confirmProtected: async () => !controller.signal.aborted,
    close() {
      abort();
      clear();
      deleted();
    },
  };
}
