import type { DietRepository } from './dietRepository';

const fileRecoveries = new WeakMap<DietRepository, Promise<void>>();

/** Shared first-open and Diet-screen file recovery. Failure may be retried after unlock. */
export function recoverDietFilesOnce(
  repository: DietRepository,
  verify?: () => void,
  expiryAlreadyChecked?: true,
): Promise<void> {
  let running = fileRecoveries.get(repository);
  if (!running) {
    running = repository
      .recover(new Date().toISOString(), verify, expiryAlreadyChecked)
      .catch(error => {
        if (fileRecoveries.get(repository) === running)
          fileRecoveries.delete(repository);
        throw error;
      });
    fileRecoveries.set(repository, running);
  }
  return running;
}
