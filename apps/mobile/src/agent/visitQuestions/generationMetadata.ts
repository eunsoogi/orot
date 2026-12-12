import { VisitQuestionGenerationSchema } from '@orot/domain';
import type {
  VisitQuestionCaveat,
  VisitQuestionGeneration,
} from '@orot/domain';
import { fingerprintConsentSnapshot } from '../execution/consentFingerprint';
import { parseMedicalDocumentExcerpt } from '../../healthEvidence/medicalDocumentExcerpt';
import type { VisitQuestionCandidate } from './taskContract';

/** Capture only exact locally validated versions; no raw evidence is copied into the saved question. */
export async function captureQuestionGeneration(
  question: VisitQuestionCandidate,
  caveats: readonly VisitQuestionCaveat[],
): Promise<VisitQuestionGeneration> {
  const sources = await Promise.all(
    [...question.citations, ...(question.generatedArtifactContext ?? [])].map(
      async source => ({
        sourceKind: source.sourceKind,
        sourceId: source.sourceId,
        evidenceId: source.evidenceId,
        sourceDigest: await fingerprintConsentSnapshot(source.sourceRevision),
        evidenceDigest: await fingerprintConsentSnapshot(
          source.evidenceRevision,
        ),
        // Kept so a saved question can still say it cited an undated document
        // after its excerpt content is no longer held.
        ...(source.sourceKind === 'personal_record' &&
        parseMedicalDocumentExcerpt(source.content)?.examDate === null
          ? { examDateUnknown: true as const }
          : {}),
      }),
    ),
  );
  return VisitQuestionGenerationSchema.parse({
    version: 1,
    caveats: [...new Set(caveats)],
    sources,
  });
}
