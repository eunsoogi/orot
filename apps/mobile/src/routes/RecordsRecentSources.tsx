import { useLayoutEffect, useState } from 'react';
import {
  RecordsSnapshotSurface,
  hasRecordsNativeSnapshotSurface,
} from './RecordsSnapshotSurface';
import { useRecentRecordsSuspension } from './useRecentRecordsSuspension';
import { StyleSheet, View } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../medicalDocuments/medicalDocumentImportService';
import type { RecordingSourceRecord } from '../recording/recordingTypes';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { RecordsRecentSourceEntry } from './RecordsRecentSourceEntry';
import { RecordsRecentSkeleton } from './RecordsRecentSkeleton';
import { RecordsRecentSourceState } from './RecordsRecentSourceState';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import type { GeneratedReportRow } from '../generatedReports/types';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { RecordsTabAuthority } from './useAppRootTab';
import { useRecordsRecentFeed } from './useRecordsRecentFeed';
import {
  recentReadAttemptEnabled,
  traceRecentFirstRow,
} from '../providers/recentReadAttempt';
import { hubSpacing } from '../layout/hubSpacing';

export interface RecordsRecentSourcesProps {
  readonly pagedAudio?: boolean;
  readonly pagedDocuments?: boolean;
  readonly recordings: readonly RecordingSourceRecord[];
  readonly recordingState: 'loading' | 'ready' | 'failed';
  readonly documents: readonly MedicalDocumentSourceRecord[];
  readonly documentsState: 'loading' | 'ready' | 'failed';
  readonly documentsError: string | null;
  readonly documentsOpening: boolean;
  readonly onRetryRecordings: () => void;
  readonly onRetryDocuments: () => void;
  readonly onOpenMedicalDocument: (sourceId: string) => void;
  readonly onOpenSavedRecordings: () => void;
  readonly onOpenRecording?: (source: RecordingSourceRecord) => void;
  readonly onOpenMemory?: (id: string) => void;
  readonly onOpenReport?: (row: GeneratedReportRow) => boolean;
  readonly active?: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly tabAuthority?: RecordsTabAuthority;
  readonly recentMaterialReadyLease?: RecentMaterialReadyLease;
  readonly retainedPaintOwner?: RecentMaterialReadyLease;
}

/** Renders actual local activity in one grouped timeline while preserving each existing destination. */
export function RecordsRecentSources(props: RecordsRecentSourcesProps) {
  const { documents, documentsOpening } = props;
  const [shieldBound, setShieldBound] = useState(false);
  const [nativeReturnGeneration, setNativeReturnGeneration] =
    useState<number>();
  const suspension = useRecentRecordsSuspension(
    props.active ?? true,
    props.ownership,
    props.tabAuthority,
  );
  const {
    records,
    groups,
    retrySources,
    retryProtectedPaint,
    openRecord,
    isLoading,
    isFresh,
    warmPaint,
    warmInteractive,
    holdingMountedList,
    retainedReadIsCurrent,
    shieldRecords,
    presentationRevision,
    confirmedReturnGeneration,
    loadErrors,
  } = useRecordsRecentFeed(props, {
    available: hasRecordsNativeSnapshotSurface,
    bound: shieldBound,
    nativeReturnGeneration,
  });
  useLayoutEffect(() => {
    suspension.update(
      (isFresh && !isLoading) || warmPaint,
      loadErrors.length > 0,
      records.length > 0,
    );
  });
  if (suspension.hidden && !holdingMountedList) return null;
  const covered = suspension.hidden || holdingMountedList;
  const inert = covered || (warmPaint && !warmInteractive);
  // A retained, exactly bound native list remains painted for ordinary
  // multitasking. The native shield still conceals real protected-data loss.
  const hidePaint = covered && !(holdingMountedList && shieldBound);
  // The focused native list stays readable to VoiceOver during reproof.
  // Its row actions still wait for the live source lease.
  const readableRetained =
    !suspension.hidden &&
    !hidePaint &&
    holdingMountedList &&
    retainedReadIsCurrent;
  const hideAccessibility = inert && !readableRetained;
  // A source failure must not add an error banner to records that are already usable.
  const hasRecords = records.length > 0;
  const status = (
    <>
      {isLoading &&
        (hasRecords || loadErrors.length === 0) &&
        (hasRecords ? (
          <RecordsRecentSourceState state="loading" onRetry={retrySources} />
        ) : (
          <RecordsRecentSkeleton />
        ))}
      {!hasRecords && loadErrors.length > 0 ? (
        <RecordsRecentSourceState
          state="failed"
          errorMessage={loadErrors.join('\n')}
          onRetry={retrySources}
        />
      ) : null}
    </>
  );

  return (
    <RecordsSnapshotSurface
      active={shieldRecords}
      onRowsCommitted={
        recentReadAttemptEnabled() &&
        !inert &&
        (props.active ?? true) &&
        !warmPaint
          ? () => {
              for (const group of groups) {
                for (const record of group.records) {
                  const row = record.material ?? record.source;
                  if (row) traceRecentFirstRow(row);
                }
              }
            }
          : undefined
      }
      onBound={setShieldBound}
      onReturnCover={setNativeReturnGeneration}
      confirmedReturnGeneration={confirmedReturnGeneration}
      terminal={!covered && loadErrors.length > 0}
      neutralStyle={styles.container}
      neutral={
        <RecordsRecentSourceState
          state="failed"
          onRetry={retryProtectedPaint}
        />
      }
      revision={
        covered || (loadErrors.length > 0 && hasRecords)
          ? undefined
          : presentationRevision
      }
      pointerEvents={inert ? 'none' : 'auto'}
      accessibilityElementsHidden={hideAccessibility}
      importantForAccessibility={
        hideAccessibility ? 'no-hide-descendants' : 'auto'
      }
      style={[styles.container, hidePaint && styles.covered]}
      testID="records-recent-sources"
    >
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.heading}>
          {t('records.recent.savedMaterialsTitle')}
        </Text>
      </View>
      {!inert ? status : null}
      {!inert &&
      !isLoading &&
      loadErrors.length === 0 &&
      records.length === 0 ? (
        <RecordsRecentSourceState
          state="empty"
          showDocumentLibraryEmpty={documents.length === 0}
          onRetry={retrySources}
        />
      ) : null}
      {records.length > 0 ? (
        <View style={styles.groups}>
          {groups.map(group => (
            <View
              key={group.key}
              style={styles.group}
              testID={`records-recent-group-${group.key}`}
            >
              <View style={styles.groupHeadingRow}>
                <Text accessibilityRole="header" style={styles.groupHeading}>
                  {group.label}
                </Text>
                <View style={styles.groupDivider} />
              </View>
              <View style={styles.rows}>
                {group.records.map(record => (
                  <RecordsRecentSourceEntry
                    key={`${record.kind}:${record.id}`}
                    documentIndex={record.documentIndex}
                    documentsOpening={documentsOpening}
                    disabled={inert}
                    groupLabel={group.label}
                    onOpen={() => {
                      if (!inert) openRecord(record);
                    }}
                    record={record}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {documentsOpening ? (
        <Text accessibilityLiveRegion="polite">
          {t('medicalDocument.source.opening')}
        </Text>
      ) : null}
    </RecordsSnapshotSurface>
  );
}

const styles = StyleSheet.create({
  container: { gap: hubSpacing.item, minWidth: 0 },
  covered: { opacity: 0 },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minWidth: 0,
  },
  heading: { color: appColors.text, fontSize: 21, fontWeight: '700' },
  groups: { gap: hubSpacing.item },
  group: { gap: 4, minWidth: 0 },
  groupHeadingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  groupHeading: { color: appColors.secondary, fontSize: 14, fontWeight: '600' },
  groupDivider: {
    backgroundColor: appColors.border,
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  rows: { gap: 6, minWidth: 0 },
});
