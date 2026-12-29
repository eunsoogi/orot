import type { RecordRepository } from '@orot/storage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AutomaticTranscriptionSnapshot } from './useAutomaticRecordingTranscription';
import {
  loadRecordingLibrarySummaries,
  type RecordingLibraryService,
  type RecordingLibrarySummary,
} from './recordingLibraryPanelHelpers';
import { subscribeSavedRecordingDetailDeleted } from './savedRecordingDetailDeletion';
import { subscribeStoppedDeletion } from '../storage/stoppedSourceDeletions';
import type { RecordingListOptions } from './recordingLibraryServiceTypes';
import { useRecordingDeletionTiming } from './useRecordingDeletionTiming';

/** Effect and deletion recovery reads share one publication owner; committed deletion remains separate. */
export function useRecordingLibraryReadState({
  service,
  automaticTranscription,
  refreshKey,
  deletionBusy = false,
  observeDetailDeletion = false,
  onReconciled,
}: {
  readonly service: RecordingLibraryService;
  readonly automaticTranscription: AutomaticTranscriptionSnapshot | null;
  readonly refreshKey?: string | null;
  readonly deletionBusy?: boolean;
  readonly observeDetailDeletion?: boolean;
  readonly onReconciled: () => void;
}) {
  const [recordings, setRecordings] = useState<
    readonly RecordingLibrarySummary[]
  >([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [deletedIds] = useState(() => new Set<string>());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ownership = useMemo(
    () => ({
      service,
      revision: 0,
      active: false,
      publishedOwner: undefined as RecordRepository | undefined,
      deletedByOwner: new WeakMap<RecordRepository, Set<string>>(),
    }),
    [service],
  );
  const deletionTiming = useRecordingDeletionTiming(recordings, deletionBusy);

  useEffect(() => {
    ownership.active = true;
    return () => {
      ownership.active = false;
      ownership.revision += 1;
    };
  }, [ownership]);

  useEffect(() => {
    if (!observeDetailDeletion) return;
    return subscribeSavedRecordingDetailDeleted((owner, sourceId) => {
      // Store the ID even if this owner's read has not reached publication yet.
      const ids = ownership.deletedByOwner.get(owner) ?? new Set<string>();
      ids.add(sourceId);
      ownership.deletedByOwner.set(owner, ids);
      if (ownership.publishedOwner !== owner) return;
      setRecordings(current =>
        current.filter(item => item.source.id !== sourceId),
      );
      setSelectedSourceId(current => (current === sourceId ? null : current));
    });
  }, [observeDetailDeletion, ownership]);

  const read = useCallback(
    async (options?: RecordingListOptions) => {
      if (observeDetailDeletion && ownership.service.listOwnedSummaries)
        return ownership.service.listOwnedSummaries(options);
      return {
        owner: undefined,
        summaries: await loadRecordingLibrarySummaries(
          ownership.service,
          options,
        ),
      };
    },
    [observeDetailDeletion, ownership],
  );

  const publish = useCallback(
    (
      { owner, summaries }: Awaited<ReturnType<typeof read>>,
      targetId?: string,
    ) => {
      ownership.publishedOwner = owner;
      const detailIds = owner && ownership.deletedByOwner.get(owner);
      const live = summaries.filter(
        item =>
          !deletedIds.has(item.source.id) && !detailIds?.has(item.source.id),
      );
      setRecordings(live);
      setSelectedSourceId(current =>
        current &&
        current !== targetId &&
        live.some(item => item.source.id === current)
          ? current
          : null,
      );
      setLoadError(false);
      onReconciled();
    },
    [deletedIds, onReconciled, ownership],
  );

  useEffect(() => {
    const revision = ++ownership.revision;
    let active = true;
    const ownsRead = () =>
      active && ownership.active && ownership.revision === revision;
    setLoading(true);
    setLoadError(false);
    read()
      .then(next => {
        if (ownsRead()) publish(next);
      })
      .catch(() => {
        if (ownsRead()) setLoadError(true);
      })
      .finally(() => {
        if (ownsRead()) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    attempt,
    automaticTranscription?.sourceId,
    automaticTranscription?.status,
    refreshKey,
    read,
    ownership,
    publish,
  ]);

  // A deletion that stopped in the opened detail changes this retained list too.
  useEffect(() => {
    if (!observeDetailDeletion || deletionBusy) return;
    return subscribeStoppedDeletion(() => {
      const { revision } = ownership;
      read({ afterDeletion: true })
        .then(next => {
          if (ownership.active && ownership.revision === revision)
            publish(next);
        })
        .catch(() => undefined);
    });
  }, [deletionBusy, observeDetailDeletion, ownership, publish, read]);

  async function refreshAfterDelete(targetId: string): Promise<boolean> {
    const revision = ++ownership.revision;
    const ownsRead = () => ownership.active && ownership.revision === revision;
    setLoading(true);
    try {
      const next = await deletionTiming.readListSummaries(() =>
        // Finishing it now would contradict the failure that is on the screen.
        read({ afterDeletion: true }),
      );
      if (!ownsRead()) return false;
      deletionTiming.markListSummaryRefresh();
      publish(next, targetId);
      return true;
    } catch {
      if (ownsRead()) setLoadError(true);
      return false;
    } finally {
      if (ownsRead()) setLoading(false);
    }
  }
  return {
    recordings,
    setRecordings,
    selectedSourceId,
    setSelectedSourceId,
    deletedIds,
    loading,
    loadError,
    retry: () => setAttempt(value => value + 1),
    deletionTiming,
    refreshAfterDelete,
  };
}
