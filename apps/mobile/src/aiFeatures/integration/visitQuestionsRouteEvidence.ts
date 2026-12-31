import type { EvidenceReference } from '@orot/agent-runtime';
import { periodReadFor } from './retainedMaterial';
import { visitQuestionCitationKey } from '../../agent/visitQuestions/evidence';
import type { VisitQuestionEvidenceMetadata } from '../../agent/visitQuestions/evidence';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from '../../agent/visitQuestions/taskContract';

/** Preserve durable generated sources and compare the exact saved citation revisions. */
export function generatedArtifactSource(
  citation: VisitQuestionEvidenceItem,
): NonNullable<VisitQuestionEvidenceMetadata['generatedArtifactSource']> {
  const locator = citation.locator;
  const type =
    typeof locator === 'object' && locator !== null && !Array.isArray(locator)
      ? (locator as Readonly<Record<string, unknown>>).type
      : undefined;
  if (
    citation.sourceKind !== 'generated_artifact' ||
    (type !== 'symptom_summary' &&
      type !== 'disease_possibilities' &&
      type !== 'daily_report' &&
      type !== 'conversation_turn' &&
      type !== 'research_publication' &&
      type !== 'research_web_explanation') ||
    citation.sourceId !== citation.evidenceId ||
    citation.sourceRevision !== citation.evidenceRevision
  )
    throw new Error('The generated artifact parent is incomplete or invalid.');
  return {
    kind:
      type === 'research_publication' || type === 'research_web_explanation'
        ? 'generated_research'
        : type === 'conversation_turn'
          ? 'generated_conversation'
          : 'generated_summary',
    type,
    id: citation.sourceId,
    revision: citation.sourceRevision,
  };
}

type CitedQuestion = Pick<
  VisitQuestionCandidate,
  'citations' | 'generatedArtifactContext'
>;

/** Turns the reviewed links of new questions into their stored sources. */
export function createCurrentVisitCitations(input: {
  readonly metadata: Map<string, VisitQuestionEvidenceMetadata>;
  readonly resolveSource: (
    reference: EvidenceReference,
  ) => EvidenceReference | undefined;
  readonly loadCitedSource: (
    item: VisitQuestionEvidenceItem,
    period?: ReturnType<typeof periodReadFor>,
  ) => Promise<VisitQuestionEvidenceItem>;
}) {
  const { metadata } = input;
  const loaded = new Map<string, VisitQuestionEvidenceItem>();
  const original = (citation: VisitQuestionEvidenceItem) => {
    const resolved = input.resolveSource(citation);
    return resolved ? { ...resolved, content: citation.content } : citation;
  };
  const keepShown = (key: string, content: string) => {
    const known = metadata.get(key)!;
    const shownContents = [
      ...new Set([...(known.shownContents ?? []), content]),
    ];
    metadata.set(key, { ...known, shownContents });
  };
  const generated = (citation: VisitQuestionEvidenceItem) => {
    const item = original(citation);
    const key = visitQuestionCitationKey(item);
    if (!metadata.get(key)?.generatedArtifactSource)
      metadata.set(key, {
        sourceRecordIds: [],
        sourceRecordRevisions: [],
        sourceDates: [],
        generatedArtifactSource: generatedArtifactSource(item),
      });
    return item;
  };
  return {
    /** AI results that were read and not cited. */
    context(question: CitedQuestion) {
      return (question.generatedArtifactContext ?? []).map(citation => {
        if (citation.sourceKind !== 'generated_artifact')
          throw new Error(
            'Generated context must reference retained artifacts.',
          );
        return generated(citation);
      });
    },
    /** One entry per source, also when the model read and cited it twice. */
    async citations(question: CitedQuestion) {
      const items = new Map<string, VisitQuestionEvidenceItem>();
      for (const citation of question.citations) {
        if (citation.sourceKind === 'external_medical')
          throw new Error(
            'Visit questions can only cite current local or retained generated evidence.',
          );
        let item: VisitQuestionEvidenceItem;
        if (citation.sourceKind === 'generated_artifact')
          item = generated(citation);
        else {
          const reference = original(citation);
          const cited = visitQuestionCitationKey(reference);
          item =
            loaded.get(cited) ??
            (await input.loadCitedSource(
              reference,
              periodReadFor(input.resolveSource(citation)),
            ));
          loaded.set(cited, item);
        }
        const key = visitQuestionCitationKey(item);
        keepShown(key, citation.content);
        if (!items.has(key)) items.set(key, item);
      }
      return [...items.values()];
    },
  };
}
