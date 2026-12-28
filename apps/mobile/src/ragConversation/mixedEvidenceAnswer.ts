import type { TaskResponderInput } from '@orot/agent-runtime';
import { t } from '../i18n';
import { renderLocalClaims } from './localEvidenceClaims';
import { renderLiteratureAnswer } from './literatureStatistics';
import {
  optionalPossibilityLiteratureRequest,
  requestsLiteratureExplanation,
} from './literatureIntent';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import { isObject } from './taskHistory';

/** Compose only independently validated source material; a comparison needs its own evidence. */
export function renderMixedEvidenceAnswer(
  value: Record<string, unknown>,
  input: Pick<TaskResponderInput, 'context' | 'evidence' | 'request'>,
) {
  const {
    context,
    evidence: { items },
    request,
  } = input;
  const local =
    'localClaims' in value
      ? renderLocalClaims(value.localClaims, items)
      : undefined;
  // The owned report may include an empty optional list. Only that exact
  // absence is equivalent to omission; a supplied claim must still bind.
  const emptyOptionalLiterature =
    value.answerKind === 'grounded' &&
    Array.isArray(value.literature) &&
    value.literature.length === 0 &&
    isObject(context) &&
    requestsRoutedPossibilityReport({ context }) &&
    optionalPossibilityLiteratureRequest(
      request,
      context.intent,
      context.typedPossibilityReport === true,
    );
  const hasLiterature = 'literature' in value && !emptyOptionalLiterature;
  const literature = hasLiterature
    ? renderLiteratureAnswer(value.literature, items)
    : undefined;
  if (
    ('localClaims' in value && !local) ||
    (hasLiterature && !literature) ||
    (!local && !literature)
  )
    return undefined;
  // A record-only result cannot satisfy a request that also asks for literature.
  const missingLiterature = Boolean(
    local && !literature && requestsLiteratureExplanation(request),
  );
  const limitations = [
    local && literature
      ? t('ragConversation.mixed.directComparisonUnavailable')
      : undefined,
    missingLiterature
      ? t('ragConversation.mixed.literatureAndComparisonUnavailable')
      : undefined,
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    sections: [
      ...(local
        ? [
            {
              title: t('conversationTemplate.possibilities.records'),
              content: local.answer,
            },
          ]
        : []),
      ...(literature
        ? [
            {
              title: t('conversationTemplate.possibilities.literature'),
              content: literature.answer,
            },
          ]
        : []),
      ...(limitations
        ? [
            {
              title: t('conversationTemplate.possibilities.comparisonLimits'),
              content: limitations,
            },
          ]
        : []),
    ],
    answer: [local?.answer, literature?.answer, limitations]
      .filter(Boolean)
      .join('\n\n'),
    localClaimPassages: local?.passages,
    localReferences: local?.references ?? [],
    literatureReferences: literature?.references ?? [],
  };
}
