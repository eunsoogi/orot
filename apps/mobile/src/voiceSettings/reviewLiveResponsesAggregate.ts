import {
  disclosedInformation,
  type SettingsDisclosureSummary,
} from '../agent/execution/settingsDisclosureSummary';
import { t } from '../i18n';
import { conversationTransmissionCopy } from '../agent/execution/conversationTransmissionDisclosure';
import {
  liveVoiceModelId,
  liveVoiceRecipient,
} from '../agent/execution/liveVoiceSettingsIdentity';
import {
  isLiveResponsesBackend,
  liveResponsesProviderId,
  liveResponsesRecipient,
  type LiveResponsesBackend,
} from './liveResponsesSettingsIdentity';

export type ReviewedLiveResponsesAggregate = Readonly<{
  backend: LiveResponsesBackend;
}>;
const receipts = new WeakMap<
  ReviewedLiveResponsesAggregate,
  { signal: AbortSignal; current: () => boolean; commonTools: boolean }
>();

/** Whichever tool model is chosen, the call audio goes to the voice model. */
const callAudioTarget = {
  recipient: liveVoiceRecipient,
  model: liveVoiceModelId,
} as const;

/** What a call sends out, to the voice model and to the tool model. */
export function liveResponsesDisclosure(
  backend: LiveResponsesBackend,
  common: boolean,
): SettingsDisclosureSummary {
  const shared = conversationTransmissionCopy('live-local-tools');
  return Object.freeze({
    providerId: liveResponsesProviderId,
    modelId: backend,
    recipient: liveResponsesRecipient,
    subtitle: common
      ? shared.subtitle
      : t('modelSettings.liveResponsesConsentTitle'),
    ...disclosedInformation([
      ...(common
        ? [
            {
              kind: 'call-audio' as const,
              target: callAudioTarget,
              text: t('modelSettings.liveConversationAudioTransmission', {
                ...callAudioTarget,
              }),
            },
          ]
        : []),
      shared.paragraph,
    ]),
    notice: common
      ? shared.notice
      : t('modelSettings.liveResponsesConsentNotice'),
  });
}

/** The paired Settings save must show exactly this operation and result
 * boundary. No prior model approval can manufacture this one-use receipt. */
export async function reviewLiveResponsesAggregate(input: {
  backend: LiveResponsesBackend;
  commonTools?: true;
  signal: AbortSignal;
  current: () => boolean;
  confirm: (
    summary: SettingsDisclosureSummary,
    signal: AbortSignal,
  ) => Promise<boolean>;
}): Promise<ReviewedLiveResponsesAggregate | undefined> {
  const { backend, signal } = input;
  const current = () => !signal.aborted && input.current();
  if (!isLiveResponsesBackend(backend) || !current()) return;
  const common = input.commonTools === true;
  const allowed = await input.confirm(
    liveResponsesDisclosure(backend, common),
    signal,
  );
  if (!allowed || !current()) return;
  const receipt = Object.freeze({ backend });
  receipts.set(receipt, { signal, current, commonTools: common });
  return receipt;
}

export function takeReviewedLiveResponsesAggregate(
  receipt: ReviewedLiveResponsesAggregate,
  backend: LiveResponsesBackend,
  signal: AbortSignal,
) {
  const owner = receipts.get(receipt);
  if (
    !owner ||
    receipt.backend !== backend ||
    owner.signal !== signal ||
    !owner.current()
  )
    return;
  receipts.delete(receipt);
  return Object.assign(() => owner.current(), {
    commonTools: owner.commonTools,
  });
}
