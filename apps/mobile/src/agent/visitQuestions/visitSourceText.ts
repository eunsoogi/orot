import {
  materialForms,
  materialValues,
} from '../../aiFeatures/integration/materialValues';
import {
  readableHealthMaterial,
  readableMoment,
} from '../../aiFeatures/integration/readableHealthMaterial';
import { readPeriod } from './questionPeriodDates';
import type { VisitQuestionEvidenceItem } from './taskContract';

type Source = Pick<
  VisitQuestionEvidenceItem,
  'sourceKind' | 'content' | 'effectiveTime'
>;

/** The text that names the days of a source. A read period ends before its
 * exclusive bound, so that bound does not name a day of the period. */
function namedDays(typed: string, readable: string) {
  const prefix = 'health_context: ';
  if (!typed.startsWith(prefix)) return readable;
  try {
    const { period, ...facts } = JSON.parse(typed.slice(prefix.length));
    return [
      JSON.stringify(readableHealthMaterial(facts, period?.timeZone)),
      ...readPeriod(period).flatMap(({ first, last }) => [first, last]),
    ].join(' ');
  } catch {
    return readable;
  }
}

/** What a cited source says: its values, the words that a model read, the days
 * that it names, and its time on the clock of the person. */
export function visitSourceText({
  sourceKind,
  content,
  effectiveTime,
}: Source) {
  const forms =
    sourceKind === 'personal_record'
      ? materialForms(content)
      : { typed: content, readable: content };
  return {
    ...forms,
    days: namedDays(forms.typed, forms.readable),
    time: readableMoment(effectiveTime ?? ''),
  };
}

/** The same sources with their values, for checks that read single fields. */
export const typedVisitSources = <Item extends Source>(
  items: readonly Item[],
): readonly Item[] =>
  items.map(item => ({ ...item, content: materialValues(item.content) }));
