import { t } from '../../i18n';
import {
  disclosedInformation,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';

/** A place in the model settings that saves a model of its own. */
export type ModelSettingsSection = (typeof sectionOrder)[number];
const sectionOrder = [
  'conversation',
  'calendar',
  'day',
  'menu',
  'voice',
] as const;

/** What one saved model sends out, with the consent record that belongs to it. */
export interface ConsentPart {
  /** The first section that uses this model. */
  readonly section: ModelSettingsSection;
  readonly summary: SettingsDisclosureSummary;
  /** No stored consent fits this account, model and scope. */
  readonly missing: boolean;
  /** Stores exactly what `summary` names; it throws when that was not stored. */
  grant(current: () => boolean): Promise<void>;
}

/** Puts the consents of several models on one sheet; each keeps its own texts. */
export function joinDisclosures(
  summaries: readonly SettingsDisclosureSummary[],
): SettingsDisclosureSummary | null {
  // A literature search runs no model, so it never stands for the whole sheet.
  const first =
    summaries.find(({ paragraphs }) =>
      paragraphs.some(({ kind }) => kind !== 'medical'),
    ) ?? summaries[0];
  if (!first) return null;
  const ordered = [first, ...summaries.filter(summary => summary !== first)];
  // One model that is used in several places is one recipient with one list.
  const models = new Map<string, SettingsDisclosureSummary>();
  for (const summary of ordered) {
    const key = [summary.providerId, summary.modelId, summary.recipient].join();
    const known = models.get(key);
    models.set(
      key,
      known
        ? {
            ...known,
            added: [...(known.added ?? []), ...(summary.added ?? [])],
            ...disclosedInformation([
              ...known.paragraphs,
              ...summary.paragraphs,
            ]),
          }
        : summary,
    );
  }
  const unique = (values: readonly string[]) => [...new Set(values)];
  const joined = [...models.values()];
  return {
    ...first,
    ...(joined.length > 1 && {
      subtitle: t('medicalAppointments.inferenceDisclosure.title'),
      models: joined,
    }),
    ...disclosedInformation(joined.flatMap(({ paragraphs }) => paragraphs)),
    notice: unique(ordered.flatMap(({ notice }) => notice.split('\n'))).join(
      '\n',
    ),
    vendorNotices: unique(
      ordered.flatMap(({ vendorNotices }) => vendorNotices ?? []),
    ),
  };
}

/**
 * One consent for everything the saved settings send out. While the overseas choice is
 * not selected no stored consent counts, so every part is named again; only the parts
 * without a record of their own are stored. What is new comes first, then the order of
 * the sections on the page.
 */
export function unifiedConsent(
  parts: readonly ConsentPart[],
  overseasSelected: boolean,
) {
  const ordered = [...parts].sort(
    (a, b) =>
      Number(b.missing) - Number(a.missing) ||
      sectionOrder.indexOf(a.section) - sectionOrder.indexOf(b.section),
  );
  const missing = ordered.filter(part => part.missing);
  return {
    summary: joinDisclosures(
      (overseasSelected ? missing : ordered).map(({ summary }) => summary),
    ),
    /** A part that fails sends nothing. The others were agreed to on the same sheet. */
    async grant(current: () => boolean) {
      let failed = false;
      for (const part of missing)
        await part.grant(current).catch(() => {
          failed = true;
        });
      if (failed) throw new Error('A consent was not saved');
    },
  };
}
