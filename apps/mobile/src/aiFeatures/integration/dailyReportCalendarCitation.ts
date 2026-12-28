import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { t } from '../../i18n';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';
import { fingerprint } from './evidenceUtils';

type Saved = Extract<DailyReportLookup, { status: 'saved' }>;
/** Calendar-derived text cites its generated report, not a fabricated persisted clinical record.
 * A clicked link reads the saved range. New evidence retains the native proof. */
export function registerReportCalendarCitation(
  saved: Saved,
  revision: string,
  registry: LocalEvidenceReferenceRegistry,
  lookup: (signal?: AbortSignal) => Promise<DailyReportLookup>,
  readSaved: typeof lookup,
) {
  const claims = [
    ...saved.report.observations,
    ...saved.report.supportedContext,
  ].filter(claim =>
    claim.sourceReferences.some(ref => ref.source === 'system_calendar'),
  );
  // Separate storage/abort failures from confirmed revision changes or deletions.
  const check = async (
    signal: AbortSignal,
    read: typeof lookup,
  ): Promise<'current' | 'changed' | 'unavailable'> => {
    if (signal.aborted) return 'unavailable';
    const value = await read(signal);
    if (signal.aborted || value.status === 'error') return 'unavailable';
    return value.status === 'saved' &&
      value.runId === saved.runId &&
      fingerprint({
        runId: value.runId,
        revision: value.revision,
        context: value.context,
        report: value.report,
        lineage: value.lineage,
      }) === revision
      ? 'current'
      : 'changed';
  };
  return referenceOnly(
    registry.add({
      reference: {
        sourceKind: 'generated_artifact',
        sourceId: saved.runId,
        evidenceId: saved.runId,
        sourceRevision: revision,
        evidenceRevision: revision,
        locator: { kind: 'generated_artifact', type: 'daily_report' },
        effectiveTime: saved.context.interval.fromInclusive,
        reviewState: 'unreviewed',
      },
      content: claims.map(claim => claim.text).join('\n'),
      validate: async (signal, context) => {
        const status = await check(
          signal,
          context.savedSource ? readSaved : lookup,
        );
        // Propagate saved-source lookup failures so readRegistrySource reports unavailable,
        // while model revalidation stays fail-closed (false).
        if (status === 'unavailable' && context.savedSource)
          throw new Error('Saved report lookup failed.');
        return status === 'current';
      },
      readSource: async (signal, mode) => {
        const status = await check(signal, mode ? readSaved : lookup);
        if (status !== 'current') return { status };
        return {
          status: 'available',
          document: {
            sourceKind: 'generated_artifact',
            sourceStatus: 'current',
            metadata: {
              type: 'daily_report',
              id: saved.runId,
              revision,
              inputLineage: 'complete',
              originFeature: 'daily_report',
              originSession: null,
              createdAt: saved.report.generatedAt,
              eventTime: saved.context.interval.fromInclusive,
              providerId: saved.context.provider.providerId,
              modelId: saved.context.provider.modelId,
              completion: 'complete',
              review: 'unreviewed',
            },
            analysis: {
              hypotheses: [
                {
                  title: t('dailyReport.systemCalendar.sourceTitle'),
                  summary: claims.map(claim => claim.text).join('\n'),
                  supportingEvidence: [],
                  contraryEvidence: [],
                  uncertainty: t('dailyReport.systemCalendar.sourceLimit'),
                  missingData: [],
                },
              ],
            },
          },
        };
      },
    }),
  );
}
