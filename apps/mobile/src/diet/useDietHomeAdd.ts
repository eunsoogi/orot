import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { askToRetrySave } from './dietPrompts';
import { registerAddedPhotos } from './dietRegistration';
import type { DietRouteActions } from './dietRouteActions';
import type { DietSession } from './dietSession';
import { useDietAddLock } from './useDietAddLock';
import { useDietPhotoAdd } from './useDietPhotoAdd';

/** The Diet root owns the same add, save and detail navigation for all of its entry points. */
export function useDietHomeAdd({
  repository,
  session,
  actions,
  setNotice,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  readonly setNotice: (notice: DietNoticeContent | null) => void;
}) {
  const add = useDietPhotoAdd(repository);
  // Saving, with its retry question, outlasts `add.busy`; adding and leaving wait for it.
  const lock = useDietAddLock();
  const startAdd = () =>
    lock.run(async isMounted => {
      setNotice(null);
      const outcome = await add.run();
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
      );
      // Leaving is locked meanwhile; launch reconciliation covers files of a home that went away.
      if (!isMounted()) {
        if (step.kind === 'saved') session.changed();
        return;
      }
      switch (step.kind) {
        case 'notice':
          setNotice(step);
          return;
        case 'review':
          session.update({ review: step.review });
          actions.push('diet-review');
          return;
        case 'saved':
          // The home unmounts when the detail opens, so the detail shows the notice.
          session.changed({
            openMealId: step.mealId,
            mealNotice: step.notice ?? null,
          });
          actions.push('diet-meal');
          return;
      }
    });
  return { busy: add.busy || lock.saving, startAdd };
}
