import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { DietNoticeContent } from './DietNotice';
import { openDietReview, reviewNotOpenedNotice } from './dietReviewOpening';
import type { DietReview, DietSession } from './dietSession';
import type { DietRepository } from './dietRepository';
import type { useDietAddLock } from './useDietAddLock';
import type { DietJobAccess } from './useDietJobAccess';

export type UnopenedDietReview = {
  readonly review: DietReview;
  readonly notice: DietNoticeContent;
  readonly held: AbortController;
};

/** A refused review push leaves the same drafts and failed picker providers on the Home. */
export function useUnopenedDietReview({
  session,
  access,
  lock,
  setNotice,
  transfer,
  onRetry,
  tellIfUnusable,
  repository,
}: {
  session: DietSession;
  access: DietJobAccess;
  lock: ReturnType<typeof useDietAddLock>;
  setNotice: Dispatch<SetStateAction<DietNoticeContent | null>>;
  transfer: (selection: AlbumRetrySelection | undefined) => void;
  onRetry: (
    selection: AlbumRetrySelection,
    ids: readonly string[],
    origin: string,
  ) => void;
  tellIfUnusable: () => void;
  repository: DietRepository;
}) {
  const unopened = useRef<UnopenedDietReview | null>(null);
  const discardReview = (review: DietReview, deferred?: boolean) =>
    repository
      .discardPhotos(
        review.drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
        deferred,
      )
      .catch(() => undefined);

  function release(entry: UnopenedDietReview) {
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
            if (openDietReview(session, current, review)) {
              transfer(review.albumRetry);
              release(entry);
            } else unopened.current = entry;
          },
          owned,
        );
      });
    const selection = review.albumRetry;
    const entry: UnopenedDietReview = {
      review,
      held,
      notice: reviewNotOpenedNotice(
        review,
        () => {
          reopen().catch(() => undefined);
        },
        selection
          ? (ids, origin) => {
              onRetry(selection, ids, origin);
            }
          : undefined,
      ),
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

  return { unopened, hold, release, discardReview };
}
