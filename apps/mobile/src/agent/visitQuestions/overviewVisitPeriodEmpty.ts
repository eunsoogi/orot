import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { readHealthContextTopics } from '../../healthEvidence/healthContext/topicReader';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextReport,
} from '../../healthEvidence/healthContext/types';
import { recentHealthContextWindow } from '../../healthEvidence/healthContext/window';

/** Whether the recent health period held no record when it was read. */
export type ReadVisitPeriodEmpty = (signal: AbortSignal) => Promise<boolean>;
export const overviewVisitPeriodDays = 30;

export function visitPeriodHasData(report: HealthContextReport) {
  return (
    report.quantities.some(series =>
      series.days.some(day => day.samples > 0),
    ) ||
    report.sleep.some(day => day.sampleCount > 0) ||
    report.symptoms.entryCount > 0 ||
    report.medications.length > 0
  );
}

/** No provider messages, no broader search, and no claim about other sources. */
export function createOverviewVisitPeriodEmptyRead(
  read: HealthContextReader,
): ReadVisitPeriodEmpty {
  return async signal => {
    const reports = await readHealthContextTopics(
      read,
      recentHealthContextWindow(overviewVisitPeriodDays),
      HEALTH_CONTEXT_TOPICS,
      signal,
    );
    return (
      !signal.aborted &&
      reports.length === HEALTH_CONTEXT_TOPICS.length &&
      reports.every(
        report => !visitPeriodHasData(report) && !report.limitations.length,
      )
    );
  };
}
