import type {
  AllowedEvidenceScope,
  TaskResponderContract,
} from '@orot/agent-runtime';

// Only explicit literature requests use this route; a past mention is not a request to search.
const koreanSource = /문헌|논문|학술\s*자료|연구\s*결과/u;
const koreanAction = /설명|요약|찾|검색|알려|분석|비교|근거|무엇|어떤|보여/u;
const englishSource =
  /\b(?:literature|papers?|research articles?|scientific studies)\b/iu;
const englishAction =
  /\b(?:explain|summari[sz]e|find|search|show|describe|compare|review|analy[sz]e|what|which)\b/iu;

/** Recognize an explicit current-turn literature request without inspecting prior messages. */
export function requestsLiteratureExplanation(question: string): boolean {
  const normalized = question.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  // A completed action followed only by thanks is an acknowledgement, not a new search.
  if (
    /^(?:문헌|논문|(?:관련\s*)?연구(?:\s*결과)?)(?:을|를)?\s*(?:찾아|알려|설명해|요약해|보여)\s*줘서\s*고마워(?:요)?[.!?]*$/u.test(
      normalized,
    )
  )
    return false;
  // Require a request immediately after “related research”; a mention or thanks is not a new search.
  const relatedResearch =
    /관련\s*연구(?:는|가|를|에\s*대해)?\s*(?:어떤|무엇|(?:알려|설명|요약|보여)(?!\s*(?:해)?줘서\s*고마워))/u;
  return (
    relatedResearch.test(normalized) ||
    (koreanSource.test(normalized) && koreanAction.test(normalized)) ||
    (englishSource.test(normalized) && englishAction.test(normalized))
  );
}

/** Only an explicit social response to a non-literature request may omit evidence. */
export function isEvidenceIndependentConversation(
  value: unknown,
  input: { request: string },
): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'answerKind' in value &&
    value.answerKind === 'conversation' &&
    !requestsLiteratureExplanation(input.request)
  );
}

/** The native literature entry must perform its exact allowlisted read.
 * Ordinary conversation and other analysis contracts are never narrowed here. */
export function requireScopedLiteratureEvidence<TResult>(
  task: TaskResponderContract<TResult>,
  intent: string | undefined,
  scope: AllowedEvidenceScope | undefined,
): TaskResponderContract<TResult> {
  if (
    intent !== 'medical-literature' ||
    !Array.isArray(scope?.sourceKinds) ||
    scope.sourceKinds.length !== 1 ||
    scope.sourceKinds[0] !== 'external_medical' ||
    !Array.isArray(scope.sourceIds) ||
    scope.sourceIds.length !== 1 ||
    scope.sourceIds[0] !== 'europe-pmc'
  )
    return task;
  return { ...task, requiredToolEvidenceKinds: ['external_medical'] };
}
