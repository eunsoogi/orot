import { t, type TranslationKey } from '../../i18n';
import {
  disclosedModelName,
  type DisclosureKind,
  type DisclosureTarget,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';

/** The rows of a consent in reading order. */
const groupKinds = {
  conversation: [
    'conversation',
    'daily-summary',
    'call-audio',
    'call-tools',
    'call-only',
  ],
  meals: ['meal-records'],
  photos: ['sent-photos', 'report-photos', 'meal-photos', 'day-photos'],
  files: ['file', 'file-text'],
  search: ['web', 'medical'],
  calendar: ['calendar'],
} as const satisfies Record<string, readonly DisclosureKind[]>;
export type DisclosureGroupId = keyof typeof groupKinds;
export const disclosureGroupIds = Object.keys(
  groupKinds,
) as DisclosureGroupId[];

export interface DisclosureGroup {
  readonly id: DisclosureGroupId;
  readonly title: string;
  readonly line: string;
  /** Full texts under the row; empty when the line already is the whole text. */
  readonly texts: readonly string[];
}

export const disclosureGroupTitle = (id: DisclosureGroupId) =>
  t(`disclosureGroup.${id}`);

const kindNames: Partial<Record<DisclosureKind, TranslationKey>> = {
  'sent-photos': 'disclosureGroup.sentPhotos',
  'report-photos': 'disclosureGroup.reportPhotos',
  'meal-photos': 'disclosureGroup.mealPhotos',
  'day-photos': 'disclosureGroup.dayPhotos',
  web: 'disclosureGroup.web',
  medical: 'disclosureGroup.medical',
};

/** Composes a line from the kinds this consent holds, so none is named that is not sent. */
function groupLine(
  id: DisclosureGroupId,
  has: (kind: DisclosureKind) => boolean,
  texts: readonly string[],
  target: DisclosureTarget | undefined,
  modelId: string,
): string {
  const kinds = groupKinds[id]
    .filter(has)
    .flatMap(kind => {
      const name = kindNames[kind];
      return name ? [t(name as 'disclosureGroup.web')] : [];
    })
    .join(', ');
  switch (id) {
    case 'conversation':
      if (has('conversation')) return t('disclosureGroup.conversationLine');
      if (has('call-tools'))
        return target
          ? [
              t('disclosureGroup.callAudioLine', { ...target }),
              t('disclosureGroup.callRecordsLine', {
                toolModel: disclosedModelName(modelId),
              }),
            ].join('\n')
          : t('disclosureGroup.callLine');
      // A call without tools has one short sentence, which needs no summary.
      return texts.join(' ');
    case 'meals':
      return t('disclosureGroup.mealsLine');
    case 'photos':
      return [
        t('disclosureGroup.photosLine', { kinds }),
        ...(has('meal-photos') || has('day-photos')
          ? [t('disclosureGroup.photosFee')]
          : []),
      ].join(' ');
    case 'files':
      return t(
        has('file')
          ? 'disclosureGroup.fileLine'
          : 'disclosureGroup.fileTextLine',
      );
    case 'search':
      return t('disclosureGroup.searchLine', { kinds });
    case 'calendar':
      return target
        ? t('disclosureGroup.calendarTargetLine', { ...target })
        : t('disclosureGroup.calendarLine');
  }
}

/** Sorts every full text of a settings consent into its row; none is dropped. */
export function groupDisclosure({
  paragraphs,
  modelId,
}: Pick<
  SettingsDisclosureSummary,
  'paragraphs' | 'modelId'
>): readonly DisclosureGroup[] {
  return disclosureGroupIds.flatMap(id => {
    const members: readonly DisclosureKind[] = groupKinds[id];
    const held = paragraphs.filter(({ kind }) => members.includes(kind));
    if (!held.length) return [];
    const texts = held.map(({ text }) => text);
    const line = groupLine(
      id,
      kind => held.some(paragraph => paragraph.kind === kind),
      texts,
      held.find(({ target }) => target)?.target,
      modelId,
    );
    return [
      {
        id,
        title: disclosureGroupTitle(id),
        line,
        texts: line === texts.join(' ') ? [] : texts,
      },
    ];
  });
}

const noticeLines = [
  ['modelSettings.consentContinuing', 'disclosureGroup.continuingLine'],
  ['modelSettings.liveResponsesConsentNotice', 'disclosureGroup.callFeeLine'],
] as const;

/** The confirmed line of a standing notice. A notice without one is shown in full,
 * so a new text can never disappear behind a line that does not cover it. */
export function disclosureNoticeLine(notice: string): string | undefined {
  const entry = noticeLines.find(([key]) => t(key) === notice);
  return entry && t(entry[1]);
}
