import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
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
    const clear = subscribeLocalDataClear(retire);
    const deleted = subscribeLocalSourceDeletion(retire);
    const app = AppState.addEventListener('change', phase => {
      if (phase === 'active' && owner.current?.() === false) retire();
    });
    const native = conversationExecutionNative()?.subscribe(event => {
      if (event.kind === 'protectedData' && !event.available) retire();
    });
    return () => {
      clear();
      deleted();
      app.remove();
      native?.();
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
