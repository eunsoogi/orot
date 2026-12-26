import { traceSavedMemoryDeletion } from './savedMemoryDeletionDiagnostics';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  correctExactSelectedHistory,
  readExactSelectedHistory,
} from './readExactSelectedHistory';
import { useRetryUnsettledMemoryRead } from './useRetryUnsettledMemoryRead';
import { StyleSheet, View } from 'react-native';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import ManualHistoryEntryDetails from '../manualHistory/ManualHistoryEntryDetails';
import ManualHistoryForm from '../manualHistory/ManualHistoryForm';
import {
  manualHistoryCorrectionDraft,
  useManualHistoryDraftState,
} from '../manualHistory/useManualHistoryDraftState';
import type {
  HistoryMemoryDetailProps,
  ManualHistoryScreenFormDraft,
  ManualHistoryScreenDraft,
  ManualHistoryScreenRecord,
  ManualHistoryScreenRepository,
} from '../manualHistory/types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
export function HistoryMemoryDetail({
  record,
  notReused,
  onChanged,
  captureCorrection,
  proveSelected,
  admitCorrection,
  onDeleted,
  isReadCurrent,
  readOwnership,
  blocked = false,
  openRepository = openHistoryRepository,
}: HistoryMemoryDetailProps) {
  const [repository, setRepository] =
    useState<ManualHistoryScreenRepository | null>(null);
  const [history, setHistory] = useState<ManualHistoryScreenRecord[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const busy = useRef(false);
  const settled = useRef(false);
  const { attempt, begin } = useRetryUnsettledMemoryRead(
    blocked,
    settled,
    isReadCurrent,
    readOwnership,
  );
  const committedCorrection = useRef<
    { id: string; receipt?: object } | undefined
  >(undefined);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { getDraft, recordDraft, clearDraft } =
    useManualHistoryDraftState(saving);
  const key = 'correction:' + record.id;
  const saveDraft = useCallback(
    (draft: ManualHistoryScreenFormDraft) => {
      recordDraft(key, draft, record);
    },
    [key, record, recordDraft],
  );
  useLayoutEffect(() => {
    const admitted = begin();
    setError('');
    let mounted = true;
    const current = () => mounted && admitted();
    async function load() {
      if (!current()) return;
      try {
        const repo = await openRepository();
        if (!current()) return;
        const versions = await readExactSelectedHistory(
          repo,
          record.id,
          current,
          proveSelected,
        );
        if (!current()) return;
        if (!versions || versions.at(-1)?.id !== record.id)
          throw new Error('Selected history is no longer current.');
        settled.current = true;
        setRepository(repo);
        setHistory(versions);
      } catch {
        if (current()) {
          settled.current = true;
          setRepository(null);
          setHistory([]);
          setError(t('manualHistory.error.history'));
        }
      }
    }
    load();
    return () => {
      mounted = false;
    };
  }, [attempt, record.id, openRepository, revision, begin, proveSelected]);
  const publishCorrection = useCallback(() => {
    const committed = committedCorrection.current;
    if (!committed || !alive.current || isReadCurrent?.() === false) return;
    committedCorrection.current = undefined;
    clearDraft(key);
    setEditing(false);
    if (committed.receipt) onChanged(committed.id, committed.receipt);
    else onChanged(committed.id);
  }, [clearDraft, isReadCurrent, key, onChanged]);
  useLayoutEffect(() => {
    if (!blocked) publishCorrection();
  }, [blocked, publishCorrection]);
  async function mutate(input?: ManualHistoryScreenDraft) {
    const current = () => alive.current && (isReadCurrent?.() ?? true);
    if (
      !repository ||
      !settled.current ||
      busy.current ||
      committedCorrection.current ||
      !current()
    )
      return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      if (input) {
        const saved = await correctExactSelectedHistory(
          repository,
          record.id,
          input,
          current,
          captureCorrection,
          admitCorrection,
        );
        if (alive.current) {
          committedCorrection.current = saved;
          publishCorrection();
        }
      } else {
        traceSavedMemoryDeletion('saved_memory_delete_confirmation', 'started');
        const removed = await repository.delete(record.id);
        if (!removed) throw new Error('Original unavailable');
        if (current()) {
          onDeleted();
          traceSavedMemoryDeletion('saved_memory_delete_receipt', 'completed');
        } else {
          traceSavedMemoryDeletion('saved_memory_delete_receipt', 'cancelled');
        }
      }
    } catch {
      if (!input)
        traceSavedMemoryDeletion('saved_memory_delete_receipt', 'failed');
      if (current())
        setError(
          t(input ? 'manualHistory.error.save' : 'manualHistory.error.delete'),
        );
    } finally {
      busy.current = false;
      if (alive.current) setSaving(false);
    }
  }
  return (
    <View style={styles.content} testID="history-memory-detail">
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
      {!repository && error ? (
        <AppButton
          title={t('savedMemory.retry')}
          onPress={() => setRevision(value => value + 1)}
        />
      ) : null}
      {!repository && !error ? <Text>{t('savedMemory.loading')}</Text> : null}
      {repository &&
        (editing ? (
          <ManualHistoryForm
            isCorrection
            initialValue={getDraft(key) ?? manualHistoryCorrectionDraft(record)}
            onDraftChange={saveDraft}
            onSave={mutate}
            onClose={() => {
              if (!busy.current) setEditing(false);
            }}
            saving={saving}
            saveDisabled={blocked}
          />
        ) : (
          <>
            <Text
              selectable
              style={styles.title}
              testID="manual-history-current-title"
            >
              {record.title}
            </Text>
            <ManualHistoryEntryDetails
              readingLayout
              provenanceNote={t('manualHistory.provenance')}
              notReused={notReused}
              entry={record}
              history={history}
              deleting={saving}
              mutationBlocked={blocked}
              onCorrect={() => {
                if (!busy.current) setEditing(true);
              }}
              onDelete={() => mutate()}
            />
            {getDraft(key) ? (
              <AppButton
                title={t('manualHistory.form.correctTitle')}
                onPress={() => setEditing(true)}
              />
            ) : null}
          </>
        ))}
      {(!repository || editing) && (
        <Text style={styles.provenance}>{t('manualHistory.provenance')}</Text>
      )}
    </View>
  );
}
async function openHistoryRepository() {
  const { openLocalManualHistoryRepository } =
    require('../manualHistory/localRepository') as typeof import('../manualHistory/localRepository');
  return openLocalManualHistoryRepository(traceSavedMemoryDeletion, true);
}
const styles = StyleSheet.create({
  content: { gap: appSpacing.cozy, minWidth: 0 },
  title: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
  },
  provenance: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
