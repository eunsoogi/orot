import { useRef } from 'react';
import { createSettingsPermissionContinuation } from '../routes/settingsPermissionContinuation';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { openSavedMeal } from './dietMenuAnalysisStart';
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
  actionCurrent,
  repositoryCurrent,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  readonly actionCurrent?: () => boolean;
  readonly repositoryCurrent?: () => boolean;
  readonly setNotice: (notice: DietNoticeContent | null) => void;
}) {
  const add = useDietPhotoAdd(repository);
  const ports = useDietMenuAnalysis();
  // Saving, with its retry question, outlasts `add.busy`; adding and leaving wait for it.
  const lock = useDietAddLock();
  // A camera or album prompt makes the app inactive, which retires the push of
  // the render that was pressed. Open the result with the current render's push.
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const startAdd = () =>
    lock.run(async isMounted => {
      const continuation = actionCurrent
        ? createSettingsPermissionContinuation({
            ownership: actions.ownership,
            canContinue: () => isMounted() && actionCurrent(),
            dismissalWaitMs: null,
          })
        : undefined;
      const ready = continuation?.ready;
      try {
        setNotice(null);
        const outcome = await add.run(undefined, ready);
        const step = await registerAddedPhotos(
          outcome,
          repository,
          new Date().toISOString(),
          askToRetrySave,
          ready,
        );
        if (step.kind === 'none') return;
        if (ready && !(await ready())) {
          if (step.kind === 'saved' && repositoryCurrent?.() === true)
            session.changed();
          // A late reviewer owns only these newly prepared candidates, never
          // the files of an already saved (or restorable) meal.
          if (step.kind === 'review')
            await repository
              .discardPhotos(
                step.review.drafts.flatMap(draft =>
                  draft.photos.map(photo => photo.id),
                ),
              )
              .catch(() => undefined);
          return;
        }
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
            latestActions.current.push('diet-review');
            return;
          case 'saved':
            await openSavedMeal({
              ports,
              session,
              actions: {
                ...actions,
                push: name => latestActions.current.push(name),
              },
              isMounted: () => isMounted() && (actionCurrent?.() ?? true),
              mealId: step.mealId,
              notice: step.notice ?? null,
            });
            return;
        }
      } finally {
        continuation?.dispose();
      }
    });
  return { busy: add.busy || lock.saving, startAdd };
}
