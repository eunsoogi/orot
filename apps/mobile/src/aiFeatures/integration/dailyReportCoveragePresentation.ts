import type { DailyReportSourceCoverage } from '@orot/domain';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';

type CoverageStatus =
  DailyReportSourceCoverage['status'] | 'recorded_scope' | 'not_included';

/** Maps verified input metadata to labels and non-color cues without inferring report success. */
export function isDailyReportRecordSource(source: string): boolean {
  return (
    source === 'health_observation' ||
    source === 'symptom_entry' ||
    source === 'dose_event' ||
    source === 'appointment'
  );
}

export function sourceLabel(value: string) {
  switch (value) {
    case 'health_observation':
      return t('dailyReport.source.health');
    case 'local_sleep_records':
      return t('healthContextCopy.sleepRecords');
    case 'symptom_entry':
      return t('dailyReport.source.symptom');
    case 'dose_event':
      return t('dailyReport.source.dose');
    case 'recording_transcript':
      return t('dailyReport.source.transcript');
    case 'appointment':
      return t('dailyReport.context.appointmentSource');
    case 'behavior_history':
    case 'medication_history':
    case 'activity_history':
      return t('dailyReport.history.title');
    case 'personal_baseline':
      return t('dailyReport.baseline.title');
    case 'system_calendar':
      return t('dailyReport.systemCalendar.sourceTitle');
    case 'calendar':
      return t('dailyReport.source.calendar');
    case 'report_selection':
      return t('dailyReport.source.selection');
    case 'record_conflicts':
      return t('dailyReport.source.conflict');
    case 'medical_document':
      return t('dailyReport.source.document');
    default:
      return t('dailyReport.source.other');
  }
}

export function sourceSymbol(value: string) {
  switch (value) {
    case 'health_observation':
      return 'heart.fill';
    case 'symptom_entry':
      return 'cross.case';
    case 'dose_event':
      return 'pills';
    case 'recording_transcript':
      return 'waveform';
    case 'appointment':
    case 'system_calendar':
    case 'personal_baseline':
    case 'calendar':
      return 'calendar';
    case 'report_selection':
      return 'checkmark.square';
    case 'record_conflicts':
      return 'exclamationmark.triangle';
    case 'medical_document':
      return 'doc.text';
    default:
      return 'doc.text';
  }
}

export function statusLabel(value: CoverageStatus) {
  switch (value) {
    case 'recorded_scope':
      return t('dailyReport.coverage.recordedScope');
    case 'available':
      return t('dailyReport.status.available');
    case 'empty':
      return t('dailyReport.status.empty');
    case 'partial':
      return undefined;
    case 'not_included':
      return t('dailyReport.status.notIncluded');
    case 'stale':
      return t('dailyReport.status.stale');
    case 'failed':
      return t('dailyReport.status.failed');
    case 'unknown':
      return t('dailyReport.coverage.stateUnknown');
  }
}

export function statusVisual(value: CoverageStatus) {
  switch (value) {
    case 'available':
      return {
        color: appColors.primaryText,
        surface: appColors.primarySoft,
        symbol: 'checkmark.circle.fill',
      };
    case 'empty':
      return {
        color: appColors.secondary,
        surface: appColors.background,
        symbol: 'minus.circle',
      };
    case 'unknown':
    case 'recorded_scope':
      return {
        color: appColors.secondary,
        surface: appColors.background,
        symbol: 'info.circle',
      };
    case 'not_included':
      return {
        color: appColors.warning,
        surface: appColors.warningSurface,
        symbol: 'minus.circle',
      };
    case 'partial':
    case 'stale':
      return {
        color: appColors.warning,
        surface: appColors.warningSurface,
        symbol: 'exclamationmark.circle',
      };
    case 'failed':
      return {
        color: appColors.danger,
        surface: appColors.dangerSurface,
        symbol: 'exclamationmark.triangle.fill',
      };
  }
}

export function syncStatusLabel(item: DailyReportSourceCoverage) {
  switch (item.syncStatus) {
    case 'complete':
      return t('dailyReport.coverage.syncComplete');
    case 'retryable':
      return t('dailyReport.coverage.syncRetryable');
    case 'not_requested':
      return t('dailyReport.coverage.syncNotRequested');
    default:
      return undefined;
  }
}

export function limitationLabel(code: string) {
  switch (code) {
    case 'recorded_behavior_not_complete_history':
      return t('dailyReport.history.limit');
    case 'observed_days_not_complete_history':
      return t('dailyReport.baseline.limit');
    case 'recording_transcript_unavailable':
      return t('dailyReport.limit.recordingTranscriptUnavailable');
    case 'transcript_segments_omitted':
      return t('dailyReport.limit.transcriptSegmentsOmitted');
    case 'transcript_segment_unreadable':
      return t('dailyReport.limit.transcriptSegmentUnreadable');
    case 'planned_events_not_attendance':
      return t('dailyReport.systemCalendar.sourceLimit');
    case 'calendar_unavailable_or_scoped_out':
      return t('dailyReport.systemCalendar.notIncluded');
    case 'calendar_read_unavailable':
      return t('dailyReport.systemCalendar.readUnavailable');
    case 'calendar_scoped_out':
      return t('dailyReport.systemCalendar.scopedOut');
    case 'ongoing_symptom_context':
      return t('dailyReport.analysis.ongoingCoverage');
    case 'partial_day':
    case 'bounded_source_sampling':
    case 'snapshot_incomplete':
      return undefined;
    case 'confirmed_appointments_only':
      return t('dailyReport.context.appointmentCoverage');
    case 'source_sync_unknown':
      return t('dailyReport.status.unknown');
    case 'source_data_stale':
      return t('dailyReport.status.stale');
    case 'source_query_failed':
      return t('dailyReport.status.failed');
    case 'sync_incomplete':
      return t('dailyReport.coverage.syncRetryable');
    case 'medication_names_not_resolved':
      return t('dailyReport.limit.medication');
    case 'selected_facts_only':
      return undefined;
    case 'conflicting_measurements':
    case 'incomparable_units':
    case 'conflicting_records_omitted':
      return t('dailyReport.limit.conflict');
    case 'documents_outside_day':
      return t('dailyReport.limit.documentsOutsideDay');
    case 'exam_date_unknown':
      return t('dailyReport.limit.examDateUnknown');
    case 'document_inventory_unavailable':
      return t('dailyReport.limit.documentInventoryUnavailable');
    case 'document_outside_day_count_unavailable':
      return t('dailyReport.limit.documentOutsideDayCountUnavailable');
    case 'document_text_unavailable':
      return t('dailyReport.limit.documentTextUnavailable');
    case 'document_excerpts_omitted':
      return t('dailyReport.limit.documentExcerptsOmitted');
    default:
      return t('dailyReport.limit.other');
  }
}
