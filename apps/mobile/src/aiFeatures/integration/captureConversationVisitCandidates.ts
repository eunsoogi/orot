import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { ConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import type { NextVisitQuestion } from '../../nextVisitQuestions/types';
import type { AiFeatureServices } from './featureServices';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { captureConversationSources } from './captureConversationSources';
import {
  captureVisitConversationEvidenceSource,
  isVisitConversationEvidenceReference,
} from './visitConversationArtifactSource';
import { stableJson } from './evidenceUtils';
import { RetainedSourceInvalidError } from './retainedSourceError';

/** Capture candidate sources with the validator from the same generation and keep their durable identities. */
export async function captureConversationVisitCandidates(input: {
  readonly target: EvidenceItem;
  readonly candidates: readonly NextVisitQuestion<VisitQuestionEvidenceItem>[];
  readonly validate: (
    reference: VisitQuestionEvidenceItem,
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly register: AiFeatureServices['registerVisitQuestionSource'];
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly signal: AbortSignal;
}) {
  const aliases = new Map<string, EvidenceItem>();
  for (const question of input.candidates)
    for (const reference of [
      ...question.citations,
      ...(question.generatedArtifactContext ?? []),
    ]) {
      const key = stableJson(reference);
      if (!aliases.has(key)) {
        if (
          input.registry.resolve(reference) &&
          !(await input.validate(reference, input.signal))
        ) {
          const result = await input.registry.readSource(
            reference,
            input.signal,
          );
          if (result.status === 'changed' || result.status === 'missing')
            throw new RetainedSourceInvalidError(
              'The original visit evidence changed before saving.',
            );
          throw new Error(
            'The original visit evidence could not be validated.',
          );
        }
        aliases.set(
          key,
          input.registry.resolve(reference)
            ? reference
            : input.register(reference, signal =>
                input.validate(reference, signal),
              ),
        );
      }
    }
  // Visit meal and sent-photo citations stay scoped to Visit Questions retention
  // so non-Visit callers of captureEvidenceSources keep refusing conversation_evidence.
  const regularAliases: EvidenceItem[] = [];
  const visitConversationAliases: EvidenceItem[] = [];
  for (const alias of aliases.values()) {
    if (isVisitConversationEvidenceReference(alias, input.registry))
      visitConversationAliases.push(alias);
    else regularAliases.push(alias);
  }
  const captured = await captureConversationSources(
    [input.target, ...regularAliases],
    input.registry,
    input.signal,
  );
  const mapping = new Map<string, EvidenceReference>(captured.mapping);
  const sources: ConversationArtifactSource[] = [...captured.sources];
  const seenSources = new Set(sources.map(source => stableJson(source)));
  for (const alias of visitConversationAliases) {
    const key = JSON.stringify(alias);
    if (mapping.has(key)) continue;
    const retained = await captureVisitConversationEvidenceSource(
      alias,
      input.registry,
      input.signal,
    );
    mapping.set(key, retained.original);
    const sourceKey = stableJson(retained.source);
    if (!seenSources.has(sourceKey)) {
      seenSources.add(sourceKey);
      sources.push(retained.source);
    }
  }
  const source = mapping.get(JSON.stringify(input.target));
  if (!source) throw new Error('The visit source cannot be retained.');
  const durable = (
    reference: VisitQuestionEvidenceItem,
  ): VisitQuestionEvidenceItem => {
    const alias = aliases.get(stableJson(reference));
    const original = alias && mapping.get(JSON.stringify(alias));
    if (!original) throw new Error('A question source cannot be retained.');
    return { ...original, content: reference.content };
  };
  const candidates = input.candidates.map(question => ({
    identity: { id: question.identity!.id },
    ...(question.kind ? { kind: question.kind } : {}),
    questionText: question.questionText,
    rationale: question.rationale,
    priority: question.priority,
    citations: question.citations.map(durable),
    ...(question.generatedArtifactContext?.length
      ? {
          generatedArtifactContext:
            question.generatedArtifactContext.map(durable),
        }
      : {}),
  }));
  return { source, candidates, sources };
}
