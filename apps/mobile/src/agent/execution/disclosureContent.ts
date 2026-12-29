import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { t } from '../../i18n';
import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  disclosurePartName,
  groupDisclosure,
  type DisclosureGroup,
} from './disclosureGroups';
import { inferenceConsentCopy } from './inferenceConsentCopy';
import {
  disclosedModelName,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';

interface DisclosureRecipient {
  readonly name: string;
  /** The service identifier that a request shows beside its recipient. */
  readonly detail?: string;
  /** Absent for a search service, which runs no model. */
  readonly model?: string;
  readonly parts: readonly string[];
}

/** What a consent sheet says, for a settings decision and for one request alike. */
export interface DisclosureContent {
  readonly itemTitle: string;
  /** The consent only adds to a stored one, so its full text starts with what is new. */
  readonly addition: boolean;
  readonly subtitle?: string;
  readonly recipients: readonly DisclosureRecipient[];
  readonly vendorNotices?: readonly string[];
  readonly groups: readonly DisclosureGroup[];
  readonly contentHint?: string;
  readonly notices: readonly string[];
}

const itemTitle = (literatureOnly: boolean) =>
  t(
    literatureOnly
      ? 'inferenceDisclosure.literatureItem'
      : 'inferenceDisclosure.transferItem',
  );

/** Every recipient with its model and the parts that go there, the chosen AI first. */
function summaryRecipients({
  recipient,
  modelId,
  paragraphs,
}: SettingsDisclosureSummary): readonly DisclosureRecipient[] {
  const rows = new Map<string, DisclosureRecipient>();
  const own = {
    recipient: apiKeyRecipientDisplayName(recipient),
    model: disclosedModelName(modelId),
  };
  const elsewhere = ({
    kind,
    target,
  }: SettingsDisclosureSummary['paragraphs'][number]) =>
    kind === 'medical' ? { recipient: 'Europe PMC', model: undefined } : target;
  for (const paragraph of [
    ...paragraphs.filter(value => !elsewhere(value)),
    ...paragraphs.filter(elsewhere),
  ]) {
    const { recipient: name, model } = elsewhere(paragraph) ?? own;
    const key = `${name}\n${model}`;
    const parts = rows.get(key)?.parts ?? [];
    const part = disclosurePartName(paragraph.kind);
    rows.set(key, {
      name,
      model,
      parts: parts.includes(part) ? parts : [...parts, part],
    });
  }
  return [...rows.values()];
}

export function summaryContent(
  summary: SettingsDisclosureSummary,
): DisclosureContent {
  return {
    itemTitle:
      summary.additionTitle ??
      itemTitle(summary.paragraphs.every(({ kind }) => kind === 'medical')),
    addition: summary.additionTitle !== undefined,
    // The page title already says this one.
    subtitle:
      summary.subtitle === t('medicalAppointments.inferenceDisclosure.title')
        ? undefined
        : summary.subtitle,
    recipients: summaryRecipients(summary),
    vendorNotices: summary.vendorNotices,
    groups: groupDisclosure(summary),
    notices: summary.notice.split('\n'),
  };
}

export function requestContent(
  request: OutboundProcessingRequest,
  calendar: boolean,
  remember: boolean,
): DisclosureContent {
  const { providerId, modelId } = request;
  const copy = inferenceConsentCopy(request);
  const account = providerId.startsWith('chatgpt-plan:');
  return {
    itemTitle: itemTitle(copy.publicSearch),
    addition: false,
    subtitle: copy.subtitle,
    recipients: [
      {
        name: account
          ? t('medicalAppointments.inferenceDisclosure.account')
          : apiKeyRecipientDisplayName(copy.recipient),
        ...(!copy.publicSearch && {
          detail: account ? undefined : providerId,
          model: disclosedModelName(modelId),
        }),
        parts: copy.groups.map(({ title }) => title),
      },
    ],
    groups: copy.groups,
    contentHint: t(
      calendar
        ? 'medicalAppointments.inferenceDisclosure.calendarPurpose'
        : 'medicalAppointments.inferenceDisclosure.reviewHint',
    ),
    notices: remember
      ? [
          t('medicalAppointments.inferenceDisclosure.remember'),
          t('medicalAppointments.inferenceDisclosure.changes'),
        ]
      : [
          t('medicalAppointments.inferenceDisclosure.oneTime'),
          t('medicalAppointments.inferenceDisclosure.unavailable'),
        ],
  };
}
