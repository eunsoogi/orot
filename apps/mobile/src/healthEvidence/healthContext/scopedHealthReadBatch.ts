import type { SqlExecutor } from '@orot/storage';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { immutableReportSnapshot } from './committedReportScope';
import { readHealthContextTopicReports } from './healthContextReport';
import { attachScopedHealthReportReceipt } from './scopedHealthReportReceipt';
import type { ScopedHealthMembers } from './scopedHealthMembers';
import type { OwnedScopedEvidenceWitness } from './scopedEvidenceWitnessAdmission';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
} from './types';
import type { HealthContextTrace } from './trace';
import {
  readHealthContextCalendar,
  type HealthContextCalendarScope,
} from './calendarReadScope';
import { healthContextCalendarParameter } from './calendarSql';
export function scopedHealthReadBatch({
  window,
  requested,
  signal,
  trace,
  calendar,
  owner,
  epoch,
  live,
}: {
  window: HealthContextWindow;
  requested: readonly HealthContextTopic[];
  signal: AbortSignal;
  trace?: HealthContextTrace;
  calendar?: HealthContextCalendarScope;
  owner: object;
  epoch: number;
  live(): boolean;
}) {
  const days =
    window.typedHeartRateCategory === undefined
      ? readHealthContextCalendar(calendar, window)
      : [];
  const preparedCalendar = days.length
    ? { days, timestampKeys: healthContextCalendarParameter(days) }
    : undefined;
  const take = async (tx: SqlExecutor, members: ScopedHealthMembers) => {
    const allowed =
      live() && (await hasMemoryOnlyTempStore(tx).catch(() => false));
    const reports = await readHealthContextTopicReports(
      tx,
      window,
      requested,
      signal,
      trace,
      undefined,
      calendar,
      undefined,
      preparedCalendar,
      'stored-days',
      allowed ? members : undefined,
    );
    return requested.map(topic => reports.get(topic)!);
  };
  const publish = (
    raw: readonly HealthContextReport[],
    members: ScopedHealthMembers,
    witness?: OwnedScopedEvidenceWitness,
  ) => {
    const reports = raw.map(immutableReportSnapshot);
    for (const [index, topic] of requested.entries())
      attachScopedHealthReportReceipt(
        owner,
        epoch,
        topic,
        reports[index]!,
        members,
        witness,
      );
    return reports;
  };

  return { days, take, publish };
}
