import { SavedConversationAnswerDetail } from './SavedConversationAnswerDetail';
import { SavedGeneratedReportDetail } from './SavedGeneratedReportDetail';
import { SavedMemoryContent } from './SavedMemoryContent';
import { retainsRouteData } from './savedMemoryReadOwnership';
import { useSavedMemoryPresentationKey } from './useSavedMemoryPresentationKey';
import { useNavigationRouteRefresh } from '../navigation/navigationRouteRefresh';
import { useNavigationLeaveStateRegistration } from '../navigation';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useContext, useMemo, useState } from 'react';
import {
  recentAgentMemoryDetailProof,
  recentManualMemoryCorrection,
} from '../generatedReports/recentMemoryTap';
import { SavedMemoryLoaderContext } from './SavedMemoryLoaderContext';
import { HistoryMemoryDetail } from './HistoryMemoryDetail';
import {
  isConversationAnswerMemory,
  isGeneratedReportMemory,
  isHistoryMemory,
} from './unifiedSavedMemories';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { reportReadingLayout } from '../layout/reportReadingLayout';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { useSavedMemories, type SavedMemory } from './useSavedMemories';
import { savedMemoryStyles as styles } from './savedMemoryStyles';
/** The native destination reloads its ID through the same foreground/deletion fences as the list. */
export function SavedMemoryDetail({
  memoryId,
  active = true,
  ownership,
  load,
  selectedOwner,
}: {
  readonly active?: boolean;
  readonly memoryId?: string;
  readonly ownership?: NavigationRouteOwnership;
  readonly load?: () => Promise<SavedMemory[]>;
  readonly selectedOwner?: () => boolean;
}) {
  const [correctionTarget, setCorrectionTarget] = useState<{
    original: string | undefined;
    id: string;
  } | null>(null);
  // A reused native route must never render the previous selection while an effect catches up.
  const selectedId =
    correctionTarget && correctionTarget.original === memoryId
      ? correctionTarget.id
      : memoryId;
  const [deletedTarget, setDeletedTarget] = useState<{
    readonly routeId: string | undefined;
    readonly selectedId: string;
    readonly ownership: NavigationRouteOwnership | undefined;
  }>();
  // A receipt is local to this exact native destination and selection. It
  // suppresses private content and requery only after the write has committed.
  const deletionCommitted =
    deletedTarget &&
    deletedTarget.routeId === memoryId &&
    deletedTarget.selectedId === selectedId &&
    deletedTarget.ownership === ownership;
  const contextLoad = useContext(SavedMemoryLoaderContext);
  const proof = recentAgentMemoryDetailProof(selectedOwner);
  const correctionProof = recentManualMemoryCorrection(selectedOwner);
  const provedLoad = useMemo(() => {
    if (!proof) return load;
    const read = load ?? contextLoad;
    return async () => {
      // An empty list says that the memory changed or is gone. A lock or a
      // failed check throws, so the detail stays loading or offers Retry.
      const current = () => retainsRouteData(ownership);
      if (!(await proof(current))) return [];
      const rows = await read();
      return (await proof(current)) ? rows : [];
    };
  }, [contextLoad, load, ownership, proof]);
  const selection = useSavedMemories(
    provedLoad,
    active && !deletionCommitted,
    ownership,
    { detailId: selectedId, owner: selectedOwner },
  );
  const { state, refresh, refreshReadOnly, readOnlyRefreshing, blocked } =
    selection;
  // A detail opened from a listed row stays bound to that row's database:
  // after a replacement it shows nothing from another database's same ID.
  const ownerLost = selectedOwner?.() === false;
  const readyRead = ownerLost ? null : selection.readyRead;
  const rows = ownerLost ? [] : selection.rows;
  const row = rows.find(value => value.id === selectedId);
  const presentationKey = useSavedMemoryPresentationKey(
    deletionCommitted ? null : readyRead,
    row,
    selectedOwner,
  );
  // Editable history and generated reports retain their own detail lifecycles.
  const isPlainMemory =
    row &&
    !isHistoryMemory(row) &&
    !isGeneratedReportMemory(row) &&
    !isConversationAnswerMemory(row);
  useNavigationRouteRefresh(
    active &&
      (Boolean(isPlainMemory || (row && isConversationAnswerMemory(row))) ||
        readOnlyRefreshing),
    refreshReadOnly,
  );
  return (
    <View
      style={[reportReadingLayout.column, styles.readingDetail]}
      testID="saved-memory-detail"
    >
      {(!row || !isHistoryMemory(row)) && <ReadOnlyMemoryNavigation />}
      <PageHeading testID="saved-memory-detail-title">
        {t('savedMemory.detailTitle')}
      </PageHeading>
      {!deletionCommitted && state === 'loading' && (
        <Text accessibilityLiveRegion="polite">{t('savedMemory.loading')}</Text>
      )}
      {!deletionCommitted && state === 'invalidated' && ownerLost && (
        <Text accessibilityLiveRegion="polite">
          {t('savedMemory.notFound')}
        </Text>
      )}
      {!deletionCommitted && state === 'invalidated' && !ownerLost && (
        <>
          <Text accessibilityLiveRegion="polite">
            {t('savedMemory.invalidated')}
          </Text>
          <AppButton
            title={t('savedMemory.reload')}
            onPress={() => {
              refresh();
            }}
          />
        </>
      )}
      {!deletionCommitted && state === 'failed' && (
        <>
          <Text accessibilityRole="alert">{t('savedMemory.failed')}</Text>
          <AppButton
            title={t('savedMemory.retry')}
            onPress={() => {
              refresh();
            }}
          />
        </>
      )}
      {!deletionCommitted && state === 'ready' && !row && (
        <Text>{t('savedMemory.notFound')}</Text>
      )}
      {deletionCommitted && active && (ownership?.isCurrent() ?? true) && (
        <Text accessibilityLiveRegion="polite">
          {t('manualHistory.notice.deleted')}
        </Text>
      )}
      {!deletionCommitted && readyRead && row && isHistoryMemory(row) && (
        <HistoryMemoryDetail
          key={presentationKey}
          record={row.record}
          notReused={row.notReused}
          blocked={blocked}
          readOwnership={ownership}
          isReadCurrent={readyRead.isCurrent}
          onDeleted={() => {
            // Route ownership can disappear before the child unmounts.
            if (!readyRead.isCurrent()) return;
            setDeletedTarget({
              routeId: memoryId,
              selectedId: row.id,
              ownership,
            });
          }}
          proveSelected={correctionProof ? proof : undefined}
          admitCorrection={correctionProof?.authorize}
          captureCorrection={correctionProof?.capture}
          onChanged={async (id, receipt) => {
            if (!readyRead.isCurrent()) return;
            if (
              correctionProof &&
              !(await correctionProof.adopt(id, receipt, readyRead.isCurrent))
            ) {
              if (readyRead.isCurrent()) refreshReadOnly();
              return;
            }
            if (!readyRead.isCurrent()) return;
            // Changing the selected ID starts its protected read. A refresh
            // here would queue an obsolete read ahead of the corrected detail.
            setCorrectionTarget({ original: memoryId, id });
          }}
        />
      )}
      {!deletionCommitted &&
        readyRead &&
        row &&
        isGeneratedReportMemory(row) && (
          <SavedGeneratedReportDetail
            key={presentationKey}
            artifactId={row.artifactId}
            reportKind={row.reportKind}
            onCurrentHealthSummary={readyRead.resumeCurrentHealthSummary}
            isReadCurrent={readyRead.isCurrent}
            canDisplay={readyRead.canDisplay}
            blocked={blocked}
            readOwnership={ownership}
          />
        )}
      {!deletionCommitted &&
        readyRead &&
        row &&
        isConversationAnswerMemory(row) && (
          <SavedConversationAnswerDetail
            key={presentationKey}
            artifactId={row.artifactId}
            isReadCurrent={readyRead.isCurrent}
            canDisplay={readyRead.canDisplay}
            blocked={blocked}
            readOwnership={ownership}
          />
        )}
      {!deletionCommitted &&
        row &&
        !isHistoryMemory(row) &&
        !isGeneratedReportMemory(row) &&
        !isConversationAnswerMemory(row) && <SavedMemoryContent memory={row} />}
    </View>
  );
}

function ReadOnlyMemoryNavigation() {
  // Read-only detail owns no unsaved operation; native Back must remain available while loading.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return null;
}
