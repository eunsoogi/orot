import type { EvidenceItem } from '@orot/agent-runtime';
import { t } from '../i18n';
import { renderLocalClaims } from './localEvidenceClaims';
import { renderLiteratureAnswer } from './literatureStatistics';
import { requestsLiteratureExplanation } from './literatureIntent';

/** Compose only independently validated source material; a comparison needs its own evidence. */
export function renderMixedEvidenceAnswer(
  value: Record<string, unknown>,
  items: readonly EvidenceItem[],
  request: string,
) {
  const local =
    'localClaims' in value
      ? renderLocalClaims(value.localClaims, items)
      : undefined;
  const literature =
    'literature' in value
      ? renderLiteratureAnswer(value.literature, items)
      : undefined;
  if (
    ('localClaims' in value && !local) ||
    ('literature' in value && !literature) ||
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
