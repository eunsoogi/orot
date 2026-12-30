import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { RecordRepository, SymptomEntry } from '@orot/storage';
import {
  pendingSymptomDeletions,
  removeLegacySymptom,
} from './legacySymptomDeletion';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { LegacySymptomFacts } from './LegacySymptomFacts';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';
import { presentConfirmation } from '../ui/confirmDialog';
import {
  afterStoppedDeletions,
  settleStoppedDeletions,
} from '../memory/finishStoppedDeletions';

export interface LegacySymptomStore {
  list(): Promise<SymptomEntry[]>;
  pending(): Promise<string[]>;
  delete(id: string): Promise<boolean>;
}

async function openLegacySymptomStore(): Promise<LegacySymptomStore> {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  const records = await openLocalStorage();
  // Read the initial list after the already-started durable recovery settles.
  await settleStoppedDeletions();
  return createLegacySymptomStore(records, id =>
    afterStoppedDeletions(
      id,
      true,
      async () => {
        const [{ openLocalAgentMemoryDatabase }, { createLocalE5RagService }] =
          await Promise.all([
            import('../storage/secureDatabase'),
            import('../rag/localE5RagService'),
          ]);
        const rag = createLocalE5RagService(
          await openLocalAgentMemoryDatabase(),
        );
        await rag.prepare();
        return removeLegacySymptom(records, rag, id);
      },
      'symptom_entry',
    ),
  );
}

/** Uses the same deletion boundary as all other personal records. */
export function createLegacySymptomStore(
  records: RecordRepository,
  remove: (id: string) => Promise<boolean>,
): LegacySymptomStore {
  return {
    list: () => records.list('symptom_entry'),
    pending: () => pendingSymptomDeletions(records),
    delete: remove,
  };
}

/** Retains access to old source data without restoring entry or editing. With
 * an ID it is the page of that one record, opened from a conversation. */
export function LegacySymptomData({
  openStore = openLegacySymptomStore,
  only,
}: {
  readonly only?: string;
  readonly openStore?: () => Promise<LegacySymptomStore>;
}) {
  const [entries, setEntries] = useState<readonly SymptomEntry[] | null>(null);
  const [pending, setPending] = useState<readonly string[]>([]);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(only !== undefined);
  const [busy, setBusy] = useState(false);
  const deleting = useRef(false);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    let active = true;
    setError(false);
    openStore()
      .then(async store => Promise.all([store.list(), store.pending()]))
      .then(([result, pendingIds]) => {
        if (active) {
          setEntries(only ? result.filter(({ id }) => id === only) : result);
          setPending(pendingIds);
          if (pendingIds.length) setExpanded(true);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [openStore, only, revision]);

  const remove = async (id: string) => {
    if (deleting.current) return;
    deleting.current = true;
    setBusy(true);
    setError(false);
    try {
      const store = await openStore();
      // The store fences derived evidence before removing its source.
      await store.delete(id);
      setEntries(current => current?.filter(entry => entry.id !== id) ?? null);
      setPending(current => current.filter(value => value !== id));
      reload();
    } catch {
      setError(true);
      const store = await openStore().catch(() => null);
      if (store) setPending(await store.pending().catch(() => []));
    } finally {
      deleting.current = false;
      setBusy(false);
    }
  };
  const confirm = (id: string) =>
    presentConfirmation(
      t('legacySymptom.deleteTitle'),
      t('legacySymptom.deleteNotice'),
      [
        { text: t('legacySymptom.cancel'), style: 'cancel' },
        {
          text: t('legacySymptom.delete'),
          style: 'destructive',
          onPress: () => remove(id),
        },
      ],
    );

  if (!error && (!entries || entries.length === 0)) return null;
  return (
    <View style={styles.section} testID="legacy-symptom-data">
      <Text accessibilityRole="header" style={styles.title}>
        {t('legacySymptom.title')}
      </Text>
      <Text>{t('legacySymptom.description')}</Text>
      {error && (
        <Text accessibilityRole="alert">{t('legacySymptom.error')}</Text>
      )}
      {error && <AppButton title={t('legacySymptom.retry')} onPress={reload} />}
      {!only && entries && entries.length > 0 && (
        <AppButton
          title={
            expanded ? t('legacySymptom.collapse') : t('legacySymptom.show')
          }
          onPress={() => setExpanded(value => !value)}
          testID="legacy-symptom-toggle"
        />
      )}
      {expanded &&
        entries?.map(entry => (
          <View
            key={entry.id}
            style={styles.record}
            testID={`legacy-symptom-${entry.id}`}
          >
            <Text>{entry.description}</Text>
            {pending.includes(entry.id) && (
              <Text accessibilityRole="alert">
                {t('legacySymptom.pending')}
              </Text>
            )}
            <LegacySymptomFacts entry={entry} />
            <AppButton
              title={t('legacySymptom.delete')}
              accessibilityLabel={t('legacySymptom.deleteLabel', {
                description: entry.description,
              })}
              disabled={busy}
              onPress={() => confirm(entry.id)}
            />
          </View>
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: appSpacing.md,
    padding: appSpacing.lg,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
  title: {
    fontSize: appFontSizes.title3,
    fontWeight: '700',
    color: appColors.text,
  },
  record: {
    gap: appSpacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.md,
  },
});
