import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { TranscriptError } from './transcriptReviewPresentation';
import type {
  TranscriptEvidenceService,
  TranscriptRecordingView,
} from './transcriptEvidenceService';

export function useTranscriptRead(
  id: string | undefined,
  service: Pick<TranscriptEvidenceService, 'load'>,
  status: string | undefined,
  setError: (error: TranscriptError | null) => void,
) {
  const [result, setResult] = useState<{
    id: typeof id;
    service: Pick<TranscriptEvidenceService, 'load'>;
    view: TranscriptRecordingView;
  }>();
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const ownerRevision = useRef(0);
  const pendingDeletions = useRef(new Set<Set<string>>());
  const view =
    result &&
    result.id === id &&
    result.service === service &&
    result.view.ownerCurrent?.() !== false
      ? result.view
      : null;
  const readOwner = useRef<(() => boolean) | undefined>(undefined);
  readOwner.current =
    result?.id === id && result?.service === service
      ? result.view.ownerCurrent
      : undefined;
  const lastSource = useRef<string | undefined>(id);
  lastSource.current = view?.source.id ?? id;
  const setView = useCallback(
    (next: TranscriptRecordingView | null) => {
      setResult(
        next && next.ownerCurrent?.() !== false
          ? { id, service, view: next }
          : undefined,
      );
    },
    [id, service],
  );

  useLayoutEffect(() => {
    const invalidateOwner = () => {
      request.current++;
      ownerRevision.current++;
    };
    const retire = () => {
      invalidateOwner();
      setResult(undefined);
      setLoading(false);
    };
    const clear = subscribeLocalDataClear(retire);
    const deletion = subscribeLocalSourceDeletion((_origin, ids) => {
      if (ids)
        for (const pending of pendingDeletions.current)
          for (const deletedId of ids) pending.add(deletedId);
      if (!ids || (lastSource.current && ids.has(lastSource.current))) retire();
    });
    const protection = conversationExecutionNative()?.subscribe(event => {
      if (event.kind === 'protectedData' && !event.available) retire();
    });
    const phase = AppState.addEventListener('change', value => {
      if (value === 'active' && readOwner.current?.() === false) retire();
    });
    return () => {
      invalidateOwner();
      clear();
      deletion();
      protection?.();
      phase.remove();
    };
  }, [id, service]);

  useEffect(() => {
    const revision = ++request.current;
    const previousOwner = readOwner.current;
    const pending = pendingDeletions.current;
    const deleted = new Set<string>();
    pending.add(deleted);
    setLoading(true);
    setError(null);
    service
      .load(id)
      .then(
        next => {
          if (revision === request.current)
            setView(
              previousOwner?.() === false ||
                (next && deleted.has(next.source.id))
                ? null
                : next,
            );
        },
        () => {
          if (revision === request.current) setError('load');
        },
      )
      .finally(() => {
        pending.delete(deleted);
        if (revision === request.current) setLoading(false);
      });
    function cancelRead() {
      pending.delete(deleted);
      request.current++;
    }
    return cancelRead;
  }, [id, service, status, setError, setView]);

  const prepareReload = () => {
    const revision = ownerRevision.current;
    const current = () =>
      revision === ownerRevision.current && view?.ownerCurrent?.() !== false;
    return async () => {
      if (!current()) return;
      const pending = pendingDeletions.current;
      const deleted = new Set<string>();
      pending.add(deleted);
      try {
        const next = await service.load(id);
        if (!current() || (next && deleted.has(next.source.id))) return;
        request.current++;
        setView(next);
        setLoading(false);
      } finally {
        pending.delete(deleted);
      }
    };
  };
  return { view, prepareReload, loading };
}
