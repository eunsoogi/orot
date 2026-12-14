import { t } from '../i18n';
import {
  ConversationCitationList,
  ConversationSourcePill,
} from '../ragConversation/ConversationSourcePill';
import {
  citationAccessibilityLabel,
  citationButtonLabel,
  citationKey,
} from './documentCitation';
import type { NextVisitEvidenceReference } from './types';

/** Uses the existing question-specific names and resolver with the shared report pills. */
export function QuestionCardSourcePills<T extends NextVisitEvidenceReference>({
  citations,
  generated,
  disabled,
  index,
  onOpenSource,
}: {
  readonly citations: readonly T[];
  readonly generated: readonly T[];
  readonly disabled: boolean;
  readonly index: number;
  readonly onOpenSource: (reference: T) => void;
}) {
  const previous = uncitedGenerated(citations, generated);
  const all = [...citations, ...previous];
  return (
    <ConversationCitationList
      count={all.length}
      controlsDisabled={disabled}
      testID={`next-visit-sources-${index}`}
      wrap
    >
      {visibleCount =>
        all.slice(0, visibleCount).map((reference, at) => {
          const contextual = at >= citations.length;
          const generatedLabel = t('visitCard.generatedSource');
          return (
            <ConversationSourcePill
              key={citationKey(reference, at)}
              testID={
                contextual
                  ? `next-visit-generated-source-${index}-${at - citations.length}`
                  : `next-visit-source-${index}-${at}`
              }
              caption={
                contextual ? generatedLabel : citationButtonLabel(citations, at)
              }
              label={
                contextual
                  ? generatedLabel
                  : citationAccessibilityLabel(citations, at)
              }
              icon="doc.text"
              disabled={disabled}
              wrapCaption
              onPress={() => {
                if (!disabled) onOpenSource(reference);
              }}
            />
          );
        })
      }
    </ConversationCitationList>
  );
}

function uncitedGenerated<T extends NextVisitEvidenceReference>(
  citations: readonly T[],
  generated: readonly T[],
): readonly T[] {
  return generated.filter(
    reference =>
      !citations.some(
        citation =>
          citation.sourceKind === reference.sourceKind &&
          citation.sourceId === reference.sourceId,
      ),
  );
}
