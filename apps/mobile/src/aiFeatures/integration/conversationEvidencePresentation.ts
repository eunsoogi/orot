import { t } from '../../i18n';
import type { EvidenceSourceDocument } from './evidenceSourceDocument';
import type { EvidenceSourceDetailSection } from './evidenceSourcePresentation';

type ConversationEvidence = Extract<
  EvidenceSourceDocument,
  { sourceKind: 'conversation_evidence' }
>;

/**
 * Show a Conversation photo or recorded meal behind a citation. The photo
 * keeps its attachment label, which is not an exam date, and the short visual
 * description the app kept; the image itself is not shown or read here. A
 * meal shows its recorded time, slot and menu names, never nutrition values.
 */
export function conversationEvidencePresentation(
  document: ConversationEvidence,
): readonly EvidenceSourceDetailSection[] {
  const { source, meal } = document;
  if (source.kind === 'conversation_photo')
    return [
      {
        title: t('evidenceSource.conversationPhoto'),
        rows: [
          { label: t('evidenceSource.source'), value: source.label },
          {
            label: t('evidenceSource.caution'),
            value: t('evidenceSource.conversationPhotoNotice'),
          },
        ],
        hero: {
          body: source.observation,
          consumedLabels: [],
        },
      },
    ];
  return [
    {
      title: t('evidenceSource.mealRecord'),
      rows: meal
        ? [
            { label: t('evidenceSource.mealTime'), value: meal.time },
            { label: t('evidenceSource.mealSlot'), value: meal.slot },
          ]
        : [{ label: t('evidenceSource.source'), value: source.label }],
      ...(meal?.menuNames.length
        ? { hero: { body: meal.menuNames.join(', '), consumedLabels: [] } }
        : {}),
    },
  ];
}
