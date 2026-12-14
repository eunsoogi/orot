import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { subscribeVisitQuestionRemovals } from '../../storage/visitQuestionRemovalLog';
import { savedVisitQuestionLoadFailure } from './savedVisitQuestionFailure';
import type { SavedVisitQuestionsLoadState } from './savedVisitQuestionTypes';
import type { NextVisitQuestionsRouteProps } from './NextVisitQuestionsRoute.types';

const loading = { status: 'loading', questions: [] } as const;

export function useSavedVisitQuestionsRead(
  appointmentId: string | null,
  read: NextVisitQuestionsRouteProps['loadSavedVisitQuestions'],
) {
  const [result, setResult] = useState<SavedVisitQuestionsLoadState>();
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const saved =
    result?.appointmentId === appointmentId &&
    (result.status !== 'ready' || result.presentationOwnerCurrent?.() !== false)
      ? result
      : undefined;
  const owner = useRef<(() => boolean) | undefined>(undefined);
  owner.current =
    saved?.status === 'ready' ? saved.presentationOwnerCurrent : undefined;
  const shown = useRef<readonly string[]>([]);
  shown.current =
    saved?.status === 'ready'
      ? saved.questions.map(question => question.identity.id)
      : [];

  useLayoutEffect(() => {
    generation.current++;
    setResult(previous =>
      previous?.appointmentId === appointmentId ? previous : undefined,
    );
    const unavailable = () =>
      appointmentId
        ? savedVisitQuestionLoadFailure(appointmentId, 'storage_read_failed')
        : undefined;
    const retire = () => {
      generation.current++;
      setResult(unavailable());
    };
    // Storage triggers delete a saved question row with any source it rests
    // on, and the removal log names every deleted row. Only a removal of a
    // shown row, or one that cannot be named, outdates the display; it is
    // read again instead of turning into a read error. Other source
    // deletions (for example a HealthKit sync) leave the saved list as saved.
    const reread = () => {
      generation.current++;
      setResult(undefined);
      setRetry(value => value + 1);
    };
    const clear = subscribeLocalDataClear(retire);
    const deleted = subscribeLocalSourceDeletion((_origin, ids) => {
      if (!ids) reread();
    });
    const removed = subscribeVisitQuestionRemovals(ids => {
      if (!ids || shown.current.some(id => ids.has(id))) reread();
    });
    const app = subscribeToAppStateChanges(phase => {
      if (phase === 'active' && owner.current?.() === false) retire();
    });
    // A lock notification keeps the displayed questions; only a real owner
    // change, data clear or removal of a shown row retires them.
    return () => {
      clear();
      deleted();
      removed();
      app.remove();
    };
  }, [appointmentId]);

  useEffect(() => {
    if (!appointmentId) return;
    let active = true;
    const request = ++generation.current;
    const previousOwner = owner.current;
    const current = () => active && generation.current === request;
    const publish = (next: SavedVisitQuestionsLoadState) => {
      if (!current() || next.appointmentId !== appointmentId) return;
      if (
        previousOwner?.() === false ||
        (next.status === 'ready' && next.presentationOwnerCurrent?.() === false)
      ) {
        setResult(
          savedVisitQuestionLoadFailure(appointmentId, 'storage_read_failed'),
        );
        return;
      }
      setResult(next);
    };
    read(appointmentId).then(publish, () =>
      publish(
        savedVisitQuestionLoadFailure(appointmentId, 'storage_read_failed'),
      ),
    );
    return () => {
      active = false;
    };
  }, [appointmentId, read, retry]);

  return {
    savedQuestions: saved ?? loading,
    retrySavedQuestions: () => setRetry(value => value + 1),
  };
}
