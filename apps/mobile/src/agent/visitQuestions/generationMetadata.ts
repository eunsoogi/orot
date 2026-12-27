import { VisitQuestionGenerationSchema } from '@orot/domain';
import type {
  VisitQuestionCaveat,
  VisitQuestionGeneration,
} from '@orot/domain';
import { fingerprintConsentSnapshot } from '../execution/consentFingerprint';
import { parseMedicalDocumentExcerpt } from '../../healthEvidence/medicalDocumentExcerpt';
import { visitQuestionCitationKey } from './evidence';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from './taskContract';

/** Whether a saved question must keep saying that this document has no exam date. */
const isUndatedDocument = (source: VisitQuestionEvidenceItem) =>
  source.sourceKind === 'personal_record' &&
  parseMedicalDocumentExcerpt(source.content)?.examDate === null;

/** Each version once, in first-seen order. Sources are the same only when kind,
 * source, excerpt and both revisions agree; another excerpt or version of one
 * document stays its own entry. An AI result is often both cited and read. */
function distinctSources(question: VisitQuestionCandidate) {
  const distinct = new Map<
    string,
    { source: VisitQuestionEvidenceItem; undated: boolean }
  >();
  for (const source of [
    ...question.citations,
    ...(question.generatedArtifactContext ?? []),
  ]) {
    const key = visitQuestionCitationKey(source);
    const seen = distinct.get(key);
    // A repeat may show other text, so the mark survives from either copy.
    if (seen) seen.undated ||= isUndatedDocument(source);
    else distinct.set(key, { source, undated: isUndatedDocument(source) });
  }
  return [...distinct.values()];
}

/** Capture only exact locally validated versions; no raw evidence is copied into the saved question. */
export async function captureQuestionGeneration(
  question: VisitQuestionCandidate,
  caveats: readonly VisitQuestionCaveat[],
  notices: readonly string[] = [],
): Promise<VisitQuestionGeneration> {
  const sources = await Promise.all(
    distinctSources(question).map(async ({ source, undated }) => ({
      sourceKind: source.sourceKind,
      sourceId: source.sourceId,
      evidenceId: source.evidenceId,
      sourceDigest: await fingerprintConsentSnapshot(source.sourceRevision),
      evidenceDigest: await fingerprintConsentSnapshot(source.evidenceRevision),
      // Kept so a saved question can still say it cited an undated document
      // after its excerpt content is no longer held.
      ...(undated ? { examDateUnknown: true as const } : {}),
    })),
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
