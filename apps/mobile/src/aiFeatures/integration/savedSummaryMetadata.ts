import type { SavedSymptomSummary } from '../../diseaseHypotheses/savedSummaries';
import type { ArtifactMetadata } from '../../healthEvidence/artifactDiscovery';
import { fingerprint } from './evidenceUtils';

export type SavedSummaryMetadata = ArtifactMetadata & {
  readonly type: 'symptom_summary' | 'disease_possibilities' | 'daily_report';
  readonly inputLineage: 'complete' | 'unknown';
};

export function savedSummaryMetadata(
  saved: SavedSymptomSummary,
): SavedSummaryMetadata {
  const summary = saved.analysis.presentation === 'symptom_summary';
  return {
    type: summary ? 'symptom_summary' : 'disease_possibilities',
    id: saved.id,
    originFeature: summary ? 'symptom_summary' : 'disease_hypotheses',
    originSession: null,
    createdAt: saved.createdAt,
    eventTime: null,
    revision: fingerprint(saved),
    providerId: saved.providerId,
    modelId: saved.modelId,
    completion: 'complete',
    review: 'unreviewed',
    inputLineage: saved.inputLineage ?? 'unknown',
  };
}

export const dailyReportArtifactTitle = (identity: {
  readonly localDate: string;
  readonly timeZone: string;
}) => `Daily report ${identity.localDate} (${identity.timeZone})`;
