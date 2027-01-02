import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { scopedHealthContextReader } from '../../healthEvidence/healthContext/scopedHealthContextReader';
import { confirmScopedStamps } from '../../healthEvidence/healthContext/scopedValidationSettlement';
import { scopedHealthLiveProof } from '../../healthEvidence/healthContext/scopedHealthLiveProof';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import { healthContextTopicReader } from '../../healthEvidence/healthContext/topicReader';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextReport,
} from '../../healthEvidence/healthContext/types';
import { recentHealthContextWindow } from '../../healthEvidence/healthContext/window';

export type VisitPeriodEmptyProof = () => Promise<boolean>;
export type CaptureVisitPeriodEmpty = (
  signal: AbortSignal,
) => Promise<VisitPeriodEmptyProof | undefined>;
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
export function createOverviewVisitPeriodEmptyProof(
  read: HealthContextReader,
  run?: ScopedHealthRun,
): CaptureVisitPeriodEmpty {
  const activeRead = run
    ? (scopedHealthContextReader(read, run) ?? read)
    : read;
  const readTogether = healthContextTopicReader(activeRead);
  return async signal => {
    if (!readTogether || signal.aborted) return undefined;
    const window = Object.freeze(
      recentHealthContextWindow(overviewVisitPeriodDays),
    );
    const snapshot = async () => {
      const reports = await readTogether(window, HEALTH_CONTEXT_TOPICS, signal);
      if (signal.aborted || reports.length !== HEALTH_CONTEXT_TOPICS.length)
        return undefined;
      const first = reports[0]!;
      const tokens = [];
      for (const [index, topic] of HEALTH_CONTEXT_TOPICS.entries()) {
        const report = reports[index]!;
        if (
          visitPeriodHasData(report) ||
          report.limitations.length ||
          !Number.isSafeInteger(report.mutationGeneration) ||
          !Number.isSafeInteger(report.deletionGeneration) ||
          first.mutationGeneration !== report.mutationGeneration ||
          first.deletionGeneration !== report.deletionGeneration ||
          report.window.fromInclusive !== window.fromInclusive ||
          report.window.toExclusive !== window.toExclusive ||
          report.window.timeZone !== window.timeZone ||
          report.window.dataAvailableThrough !== window.dataAvailableThrough
        )
          return undefined;
        tokens.push(
          healthContextRevision(
            { kind: 'health_context_period', version: 1, topic, window },
            report,
          ),
        );
      }
      return {
        token: JSON.stringify([
          first.mutationGeneration,
          first.deletionGeneration,
          tokens,
        ]),
        proofs: reports.map(scopedHealthLiveProof),
      };
    };
    const exact = await snapshot();
    if (!exact) return undefined;
    if (run && exact.proofs.every(proof => proof?.run === run))
      return async () => {
        const stamps: (() => boolean)[] = [];
        for (const proof of exact.proofs) {
          const checked = await proof!.readCurrent(signal);
          if (checked.status !== 'current' || !checked.commitCurrent?.())
            return false;
          stamps.push(checked.current!);
        }
        return (await confirmScopedStamps(stamps)) && !signal.aborted;
      };
    return async () =>
      !signal.aborted &&
      (await snapshot())?.token === exact.token &&
      !signal.aborted;
  };
}
