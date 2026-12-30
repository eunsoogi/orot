/** What one full disclosure text covers. It picks the row that text belongs to. */
export type DisclosureKind =
  | 'conversation'
  | 'daily-summary'
  | 'call-audio'
  | 'call-tools'
  | 'meal-records'
  | 'sent-photos'
  | 'report-photos'
  | 'meal-photos'
  | 'day-photos'
  | 'file'
  | 'file-text'
  | 'web'
  | 'medical'
  | 'calendar';

/** A recipient and its model, written as the consent writes them at its top. */
export interface DisclosureTarget {
  readonly recipient: string;
  readonly model: string;
}

/** The model as the consent names it, at its top and in a row. */
export const disclosedModelName = (modelId: string) =>
  modelId === 'gpt-6-luna' ? 'GPT-6-Luna' : modelId;

export type DisclosureParagraph = {
  /** The full text, shown word for word in the full view. */
  readonly text: string;
} & (
  | {
      readonly kind: Exclude<DisclosureKind, 'call-audio'>;
      /** Set only when this goes to another recipient or model than the top names. */
      readonly target?: DisclosureTarget;
    }
  // The call audio never goes to the tool model at the top.
  | { readonly kind: 'call-audio'; readonly target: DisclosureTarget }
);

/** A settings decision has no runtime request, records, messages, or preview. */
export interface SettingsDisclosureSummary {
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
  /** What the consent stored for this model did not name; the full text starts with it. */
  readonly added?: readonly DisclosureKind[];
  readonly subtitle: string;
  /** Every full text of this consent, in order; the sheet groups them into rows. */
  readonly paragraphs: readonly DisclosureParagraph[];
  /** The same texts joined, so that both can never name different information. */
  readonly information: string;
  readonly notice: string;
  /** Vendor-term caution texts from the API-key registry, shown before the notice. */
  readonly vendorNotices?: readonly string[];
  /** The consents of several models on one sheet; each keeps its recipient and texts. */
  readonly models?: readonly SettingsDisclosureSummary[];
  /** Says what happens without the consent, when that is not a plain cancel. */
  readonly cancelLabel?: string;
}

/** Whether a consent names anything that goes to a model outside the device. A literature
 * search runs no model, so an on-device model that only searches does not count. */
export const namesExternalModel = ({
  paragraphs,
}: Pick<SettingsDisclosureSummary, 'paragraphs'>) =>
  paragraphs.some(({ kind }) => kind !== 'medical');

/** Builds both forms of the disclosed information from one list. */
export function disclosedInformation(
  paragraphs: readonly DisclosureParagraph[],
): Pick<SettingsDisclosureSummary, 'paragraphs' | 'information'> {
  return {
    paragraphs,
    information: paragraphs.map(({ text }) => text).join('\n'),
  };
}
