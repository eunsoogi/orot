import { useLayoutEffect } from 'react';
import { useRecentMergeAnchor } from './useRecentMergeAnchor';
import { recentRecordIdentity } from './useRecentVisibleMerge';
import { StyleSheet, View } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../medicalDocuments/medicalDocumentImportService';
import type { RecordingSourceRecord } from '../recording/recordingTypes';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { RecordsRecentSourceEntry } from './RecordsRecentSourceEntry';
import { RecordsRecentSkeleton } from './RecordsRecentSkeleton';
import { RecordsRecentSourceState } from './RecordsRecentSourceState';
import type { GeneratedReportRow } from '../generatedReports/types';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { RecordsTabAuthority } from './useAppRootTab';
import { recentDeletionFailure } from './recentStoppedDeletions';
import { useRecordsRecentFeed } from './useRecordsRecentFeed';
import {
  recentReadAttemptEnabled,
  traceRecentFirstRow,
} from '../providers/recentReadAttempt';
import { hubSpacing } from '../layout/hubSpacing';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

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
  readonly onOpenMedicalDocument: (
    sourceId: string,
    owner?: () => boolean,
  ) => void;
  readonly onOpenSavedRecordings: () => void;
  readonly onOpenRecording?: (source: RecordingSourceRecord) => void;
  readonly onOpenMemory?: (id: string, owner?: () => boolean) => void;
  readonly onOpenReport?: (row: GeneratedReportRow) => boolean;
  readonly active?: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly tabAuthority?: RecordsTabAuthority;
}

/** Renders actual local activity in one grouped timeline while preserving each existing destination. */
export function RecordsRecentSources(props: RecordsRecentSourcesProps) {
  const { documents, documentsOpening } = props;
  const {
    records,
    groups,
    retrySources,
    openRecord,
    isLoading,
    loadErrors,
    provisional,
    partial,
    retryableRetainedFailure,
    uncoveredRetained,
  } = useRecordsRecentFeed(props);
  const anchor = useRecentMergeAnchor(
    records,
    provisional,
    props.active !== false,
  );
  const inert = props.active === false;
  useLayoutEffect(() => {
    if (inert || !recentReadAttemptEnabled()) return;
    for (const record of records) {
      const row = record.material ?? record.source;
      if (row) traceRecentFirstRow(row);
    }
  }, [inert, records]);
  const hasRecords = records.length > 0;
  const status = (
    <>
      {isLoading && !hasRecords && loadErrors.length === 0 ? (
        <RecordsRecentSkeleton />
      ) : null}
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
    <View
      ref={anchor.scope}
      onLayout={anchor.onLayout}
      collapsable={false}
      pointerEvents={inert ? 'none' : 'auto'}
      style={styles.container}
      testID="records-recent-sources"
    >
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={styles.heading}>
          {t('records.recent.savedMaterialsTitle')}
        </Text>
      </View>
      {status}
      {!isLoading && loadErrors.length === 0 && records.length === 0 ? (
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
                    key={recentRecordIdentity(record)}
                    rowRef={anchor.refFor(record)}
                    onLayout={anchor.onLayout}
                    documentIndex={record.documentIndex}
                    documentsOpening={documentsOpening}
                    disabled={inert}
                    groupLabel={group.label}
                    onOpen={() => {
                      if (!inert) openRecord(record);
                    }}
                    record={record}
                    failure={recentDeletionFailure(record, props)}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {hasRecords &&
      !partial &&
      (isLoading || (uncoveredRetained && !retryableRetainedFailure)) ? (
        <RecordsRecentSourceState
          state="loading"
          waitingForPage={isLoading}
          announceLoading={!inert}
          onRetry={retrySources}
        />
      ) : null}
      {/* Retry keeps certified rows and uses the exact failed page request. */}
      {hasRecords &&
      (partial || retryableRetainedFailure) &&
      loadErrors.length > 0 ? (
        <RecordsRecentSourceState
          state="failed"
          errorMessage={loadErrors.join('\n')}
          onRetry={retrySources}
        />
      ) : null}
      {documentsOpening ? (
        <Text accessibilityLiveRegion="polite">
          {t('medicalDocument.source.opening')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: hubSpacing.item, minWidth: 0 },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minWidth: 0,
  },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.title1,
    fontWeight: '700',
  },
  groups: { gap: hubSpacing.item },
  group: { gap: appSpacing.xs, minWidth: 0 },
  groupHeadingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.compact,
  },
  groupHeading: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  groupDivider: {
    backgroundColor: appColors.border,
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  rows: { gap: appSpacing.tight, minWidth: 0 },
});
