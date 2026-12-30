import type { PhotoOmissionReason } from '../healthEvidence/analysisExclusions';
import { t, type TranslationKey } from '../i18n';
import { unreadSourceTitles } from './unreadSourceTitles';

/** The forms that the values inside a notice can have, as pattern sources. */
type Values = Readonly<Record<string, () => string>>;

const count = () => String.raw`\d+`;
const date = () => String.raw`\d{4}-\d{2}-\d{2}`;
const dates = () => `${date()}(?:~${date()}|(?:, ${date()}){0,2})`;
const listOf = (names: readonly string[]) => {
  const one = `(?:${names.map(literal).join('|')})`;
  return `${one}(?:, ${one})*`;
};
const omissionReasons: Readonly<Record<PhotoOmissionReason, true>> = {
  missing: true,
  permission: true,
  unsupported: true,
  unavailable: true,
  budget: true,
  unreadable: true,
};
const reason = () =>
  listOf(
    (Object.keys(omissionReasons) as PhotoOmissionReason[]).map(name =>
      t(`evidenceSource.photoOmitted.${name}`),
    ),
  );
const usedPhotos = () =>
  pattern('evidenceSource.usedConversationPhoto', {
    label: () => pattern('evidenceSource.conversationImage', { date }),
    count,
  });

/** Every notice that the app writes below a model's answer. `answerNotice`
 * accepts only these, so a new notice does not compile until it is listed. */
const answerNotices = {
  'ragConversation.mixed.recordComparisonUnavailable': {},
  'externalMedicalEvidence.answer.publicWebDisclaimer': {},
  'externalMedicalEvidence.answer.publicLiteratureDisclaimer': {},
  'ragConversation.literature.historicalRankedEvidence': {},
  'ragConversation.literature.historicalEvidence': {},
  'ragConversation.unreadSource.notice': {
    sources: () => listOf(unreadSourceTitles()),
  },
  'ragConversation.unreadSource.memoryPartlyExcluded': {},
  'ragConversation.conversation.priorDialogueOmitted': {},
  'ragConversation.conversation.continuationAvailable': {},
  'externalMedicalEvidence.publicSearchKeyUnavailable': {},
  'externalMedicalEvidence.publicSearchEmptyNotice': {},
  'externalMedicalEvidence.publicSearchConsentNotice': {},
  'externalMedicalEvidence.publicSearchUnavailableNotice': {},
  'externalMedicalEvidence.publicSearchLaterFailedNotice': {},
  'evidenceSource.usedConversationPhotos': { line: usedPhotos },
  'evidenceSource.conversationPhotos': { count, dates, reason },
  'evidenceSource.conversationAttachments': { count, dates, reason },
  'evidenceSource.mealNotUsed': { count },
  'ragConversation.possibilityPhotoUnavailable': {},
} as const satisfies Partial<Record<TranslationKey, Values>>;

export type AnswerNoticeKey = keyof typeof answerNotices;
export const answerNoticeKeys = Object.keys(
  answerNotices,
) as readonly AnswerNoticeKey[];

declare const listed: unique symbol;
/** Text of a listed notice. Only `answerNotice` makes one. */
export type AnswerNotice = string & { readonly [listed]: true };

export const answerNotice = <Key extends AnswerNoticeKey>(
  key: Key,
  ...values: Parameters<typeof t<Key>> extends [Key, ...infer Rest]
    ? Rest
    : never
) => t(key, ...(values as never)) as AnswerNotice;

const boundary = '\n\n';

/** The one way to put a notice below an answer. */
export const withAnswerNotice = (answer: string, notice: AnswerNotice) =>
  answer + boundary + notice;

/** Whether `text` is this answer, or this answer with nothing but the app's own
 * notices below it. Space at either end of the answer does not count. A notice
 * in another language or with unknown values is not recognized. */
export function isAnswerWithNotices(text: string, answer: string) {
  const own = answer.trim();
  const whole = text.trim();
  if (!own || !whole.startsWith(own)) return false;
  const below = whole.slice(own.length);
  if (!below) return true;
  if (!/^\s*\n\n/u.test(below)) return false;
  const known = answerNoticeKeys.map(
    key => new RegExp(`^${pattern(key, answerNotices[key])}$`, 'u'),
  );
  return below
    .trimStart()
    .split(boundary)
    .every(paragraph => known.some(notice => notice.test(paragraph)));
}

/** A catalog text as a pattern. A value without a known form stays a literal
 * placeholder, which no shown notice contains. */
function pattern(key: TranslationKey, values: Values) {
  const template = (t as (name: TranslationKey) => string)(key);
  return template
    .split(/(\{[A-Za-z][A-Za-z0-9_]*\})/u)
    .map(part => values[part.slice(1, -1)]?.() ?? literal(part))
    .join('');
}

function literal(text: string) {
  return text.replace(/[\\^$.*+?()[\]{}|/]/gu, String.raw`\$&`);
}
