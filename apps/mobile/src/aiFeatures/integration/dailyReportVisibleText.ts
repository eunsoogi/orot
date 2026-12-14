import { t } from '../../i18n';

/** Drop exact historical app-authored suffixes, not arbitrary model/user prose.
 * Source controls continue to bind the original saved paragraph. */
export function withoutLegacyDailyCaveat(text: string): string {
  const suffixes = [
    t('dailyReport.assessment.sleepMeaning', { duration: '' }),
    t('dailyReport.assessment.uncomparedMeaning', { observation: '' }),
  ];
  const edge = text.trimEnd();
  const suffix = suffixes.find(value => edge.endsWith(value));
  return suffix ? edge.slice(0, -suffix.length) : text;
}
