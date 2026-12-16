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
  notices: readonly string[] = [],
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
    ...(notices.length ? { notices: [...new Set(notices)].slice(0, 4) } : {}),
  });
}

/** Capture metadata only for this generation's new candidates. Saved rows and
 * edits of a saved list keep what they had: they are not a new generation. */
export function prepareQuestionGenerations(input: {
  readonly questions: readonly VisitQuestionCandidate[];
  readonly expectedSavedQuestions: readonly { readonly id: string }[];
  readonly generationCaveats?: readonly VisitQuestionCaveat[];
  readonly generationQuestionIds?: readonly string[];
  readonly generationNotices?: readonly string[];
}) {
  return Promise.all(
    input.questions.map(question => {
      if (
        input.generationCaveats === undefined ||
        input.expectedSavedQuestions.some(
          row => row.id === question.identity?.id,
        ) ||
        (input.generationQuestionIds &&
          !input.generationQuestionIds.includes(question.identity!.id))
      )
        return undefined;
      return captureQuestionGeneration(
        question,
        input.generationCaveats,
        input.generationNotices,
      );
    }),
  );
}
