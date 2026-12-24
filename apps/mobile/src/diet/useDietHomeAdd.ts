import { useRef, type Dispatch, type SetStateAction } from 'react';
import { t } from '../i18n';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import { openSavedMeal } from './dietMenuAnalysisStart';
import { askToRetrySave } from './dietPrompts';
import { registerAddedPhotos } from './dietRegistration';
import { openDietReview, reviewNotOpenedNotice } from './dietReviewOpening';
import type { DietRouteActions } from './dietRouteActions';
import type { DietReview, DietSession } from './dietSession';
import { useDietAddLock } from './useDietAddLock';
import { useDietJobAccess } from './useDietJobAccess';
import { useDietPhotoAdd } from './useDietPhotoAdd';

type Unopened = {
  readonly review: DietReview;
  readonly notice: DietNoticeContent;
  readonly held: AbortController;
};

/** The Diet root owns the same add, save and detail navigation for all of its entry points. */
export function useDietHomeAdd({
  repository,
  session,
  actions,
  setNotice,
  visitCurrent,
  repositoryCurrent,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  /** The pressed render's stay on this tab and date; it ignores the app phase. */
  readonly visitCurrent?: () => boolean;
  readonly repositoryCurrent?: () => boolean;
  readonly setNotice: Dispatch<SetStateAction<DietNoticeContent | null>>;
}) {
  const add = useDietPhotoAdd(repository);
  const ports = useDietMenuAnalysis();
  // Saving, with its retry question, outlasts `add.busy`; adding and leaving wait for it.
  const lock = useDietAddLock();
  // A prompt, an app switch or a lock retires the push of the pressed render.
  // The add waits for them to end and then uses the current render's push.
  const access = useDietJobAccess(actions);
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const unopened = useRef<Unopened | null>(null);

  const discardReview = (review: DietReview) =>
    repository
      .discardPhotos(
        review.drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
      )
      .catch(() => undefined);

  /** Only lost data needs a word; leaving the screen is the person's own choice. */
  function tellIfUnusable() {
    if (access.dataRevoked())
      session.update({ homeNotice: t('diet.day.photosUnusable') });
  }

  function release(entry: Unopened) {
    unopened.current = null;
    entry.held.abort();
    setNotice(shown => (shown === entry.notice ? null : shown));
  }

  /** Keeps the photos while the person stays, and discards them once on a real exit. */
  function hold(review: DietReview, owned: () => boolean) {
    const held = new AbortController();
    const reopen = () =>
      lock.run(async () => {
        await access.open(
          held.signal,
          current => {
            if (unopened.current !== entry) return;
            // Navigation retires this screen at once; the review owns the files then.
            unopened.current = null;
            if (openDietReview(session, current, review)) release(entry);
            else unopened.current = entry;
          },
          owned,
        );
      });
    const entry: Unopened = {
      review,
      held,
      notice: reviewNotOpenedNotice(review, () => {
        reopen().catch(() => undefined);
      }),
    };
    unopened.current = entry;
    setNotice(entry.notice);
    access
      .untilEnded(held.signal, owned)
      .then(() => {
        if (unopened.current !== entry) return;
        release(entry);
        tellIfUnusable();
        return discardReview(review);
      })
      .catch(() => undefined);
  }

  const startAdd = () =>
    lock.run(async isMounted => {
      const { signal } = new AbortController();
      const owned = () => isMounted() && (visitCurrent?.() ?? true);
      const ready = visitCurrent
        ? () => access.ready(signal, owned)
        : undefined;
      const previous = unopened.current;
      if (previous) {
        release(previous);
        await discardReview(previous.review);
      }
      setNotice(null);
      const outcome = await add.run(ready, (task, settled) =>
        access.run(signal, task, settled),
      );
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
        ready,
      );
      if (step.kind === 'none') return tellIfUnusable();
      if (ready && !(await ready())) {
        if (step.kind === 'saved' && repositoryCurrent?.() === true)
          session.changed();
        // A late reviewer owns only these newly prepared candidates, never
        // the files of an already saved (or restorable) meal.
        if (step.kind === 'review') {
          await discardReview(step.review);
          tellIfUnusable();
        }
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
          if (!openDietReview(session, latestActions.current, step.review))
            hold(step.review, owned);
          return;
        case 'saved':
          await openSavedMeal({
            ports: {
              ...ports,
              // A lock can make the stored model or consent unreadable for a moment.
              check: trigger =>
                access.run(
                  signal,
                  () => ports.check(trigger),
                  gate => gate.status !== 'unavailable',
                ),
            },
            session,
            actions: {
              ...actions,
              push: name => latestActions.current.push(name),
            },
            isMounted: ready ?? isMounted,
            mealId: step.mealId,
            notice: step.notice ?? null,
          });
          return;
      }
    });
  return { busy: add.busy || lock.saving, startAdd };
}
