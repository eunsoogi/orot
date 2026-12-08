import { traceSavedMemoryDeletion } from './savedMemoryDeletionDiagnostics';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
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
  ManualHistoryScreenFormDraft,
  ManualHistoryScreenDraft,
  ManualHistoryScreenRecord,
  ManualHistoryScreenRepository,
} from '../manualHistory/types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Existing originals retain their correction lineage and explicit destructive confirmation.
 * No create operation is exposed. The parent unmounts this content at every privacy boundary. */
export function HistoryMemoryDetail({
  record,
  onChanged,
  onDeleted,
  isReadCurrent,
  blocked = false,
  openRepository = openHistoryRepository,
}: {
  readonly record: ManualHistoryScreenRecord;
  readonly onChanged: (id: string) => void;
  readonly onDeleted: () => void;
  readonly isReadCurrent?: () => boolean;
  readonly blocked?: boolean;
  readonly openRepository?: () => Promise<ManualHistoryScreenRepository>;
}) {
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
  const attempt = useRetryUnsettledMemoryRead(blocked, settled);
  const committedCorrection = useRef<string | undefined>(undefined);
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
    settled.current = false;
    setError('');
    let mounted = true;
    const current = () => mounted && (isReadCurrent?.() ?? true);
    async function load() {
      if (!current()) return;
      try {
        const repo = await openRepository();
        if (!current()) return;
        const versions = await repo.history(record.id);
        if (!current()) return;
        // The list and detail read can straddle a correction. Only the exact
        // selected tip owns the current body and whole-lineage delete action.
        if (versions[versions.length - 1]?.id !== record.id)
          throw new Error('Selected history is no longer current.');
        settled.current = true;
        setRepository(repo);
        setHistory(versions);
      } catch {
        if (current()) {
          settled.current = true;
          setError(t('manualHistory.error.history'));
        }
      }
    }
    load();
    return () => {
      mounted = false;
    };
  }, [attempt, record.id, openRepository, revision, isReadCurrent]);

  const publishCorrection = useCallback(() => {
    const committed = committedCorrection.current;
    if (!committed || !alive.current || isReadCurrent?.() === false) return;
    committedCorrection.current = undefined;
    clearDraft(key);
    setEditing(false);
    onChanged(committed);
  }, [clearDraft, isReadCurrent, key, onChanged]);
  useLayoutEffect(() => {
    if (!blocked) publishCorrection();
  }, [blocked, publishCorrection]);

  async function mutate(input?: ManualHistoryScreenDraft) {
    // Native Back/lock can revoke the ready read before React removes this
    // button or form. Never let its already queued callback edit an old row.
    const current = () => alive.current && (isReadCurrent?.() ?? true);
    if (
      !repository ||
      busy.current ||
      committedCorrection.current ||
      !current()
    )
      return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      // Reuse repository source/deletion fences; never recreate a missing original.
      if (input) {
        const saved = await repository.correct(record.id, input);
        if (alive.current) {
          committedCorrection.current = 'manual-history:' + saved.id;
          publishCorrection();
        }
      } else {
        traceSavedMemoryDeletion('saved_memory_delete_confirmation', 'started');
        const removed = await repository.delete(record.id);
        if (!removed) throw new Error('Original unavailable');
        // Receipt marks publication to the owning detail, not a measured native frame.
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

/** Defer native database modules until a protected original detail is actually opened. */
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
