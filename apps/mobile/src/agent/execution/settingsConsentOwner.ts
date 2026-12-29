import {
  analysisPhotoUse,
  canDiscloseAnalysisPhoto,
} from './analysisPhotoScope';
import {
  canDiscloseDirectPhoto,
  directPhotoConsentScope,
} from './directPhotoConsentScope';
import {
  disclosedFileTransfer,
  isSelectedFilePurpose,
} from './selectedFileConsentScope';
import {
  liveVoiceAudioPurpose,
  liveVoiceResultPurpose,
  voiceSettingsIdentity,
} from './liveVoiceSettingsIdentity';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { resolveCalendarModel } from '../../calendarModelSettings/resolveCalendarModel';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { voiceSelectionMutation } from '../../voiceSettings/voiceConsentIdentity';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentCredential } from './settingsConsentCredential';
import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';
import { supportsReportModelLookup } from '../../providers/apiKey/reportApiKeySelection';
import type { SettingsConsentOwner } from './settingsConsentAuthorization';
import type {
  SettingsConsentDomain,
  SettingsConsentSlot,
} from '../../storage/settingsConsentStorage';
import { t } from '../../i18n';

/** Resolves the actual persisted owner afresh; a request cannot nominate an account
 * or turn an unknown purpose into an approved feature. The authorization layer also
 * checks the closed purpose/category catalog before retaining its live witness. */
export async function resolveSettingsConsentOwner(
  request: OutboundProcessingRequest,
): Promise<SettingsConsentOwner | null> {
  const purpose = request.consentScope?.purpose;
  if (!purpose || request.signal.aborted) return null;
  const domain: SettingsConsentDomain =
    purpose === 'public_web_search'
      ? 'public-web'
      : purpose === 'public_medical_search'
        ? 'medical-search'
        : 'model';
  const slot: SettingsConsentSlot =
    purpose === 'calendar_classification'
      ? 'calendar'
      : purpose === 'realtime_audio' ||
          purpose === 'realtime_result' ||
          purpose === liveVoiceAudioPurpose ||
          purpose === liveVoiceResultPurpose
        ? 'voice'
        : 'conversation';
  return resolveSettingsConsentTarget(slot, domain, request, purpose);
}

/** Scoped read-only witness for current settings review, without any inference payload. */
export async function resolveSettingsConsentTarget(
  slot: SettingsConsentSlot,
  domain: SettingsConsentDomain,
  target: Pick<
    OutboundProcessingRequest,
    'providerId' | 'modelId' | 'recipient' | 'signal'
  > & {
    readonly selected?: {
      readonly providerId: string;
      readonly modelId: string;
    };
  },
  purpose?: string,
): Promise<SettingsConsentOwner | null> {
  // Live Responses has its own exact device-bound receipt, never a generic text route.
  if (target.signal.aborted || slot === 'voice-responses') return null;
  const selectionCurrent =
    slot === 'voice'
      ? voiceSelectionMutation.capture()
      : (slot === 'calendar'
          ? calendarModelStore
          : providerSelectionStore
        ).liveWitness();
  if (!selectionCurrent) return null;
  let selected: { providerId: string; modelId: string; recipient: string };
  let reportMembership: (() => boolean) | undefined;
  if (slot === 'voice') {
    const value = await voiceSettingsStore.load();
    if (value.mode !== 'openai-api' || !value.hasApiKey) return null;
    const identity = purpose
      ? voiceSettingsIdentity(value.model, purpose)
      : null;
    if (!identity) return null;
    selected = identity;
  } else {
    let value = await (slot === 'calendar'
      ? resolveCalendarModel()
      : resolveSelectedAiProvider(
          undefined,
          undefined,
          purpose === 'record_conversation' || (domain !== 'model' && purpose)
            ? 'conversation-text'
            : undefined,
        ));
    // A previously verified report model can re-prove the exact Settings grant
    // without another lookup, a complete Settings refresh, or new disclosure.
    if (
      value.status === 'unavailable' &&
      slot === 'conversation' &&
      supportsReportModelLookup(target.providerId) &&
      (domain === 'public-web' ||
        [
          'visit_questions',
          'daily_report',
          'record_conversation',
          'disease_hypotheses',
          'symptom_summary',
        ].includes(purpose ?? ''))
    ) {
      value = await resolveSelectedAiProvider(undefined, undefined, {
        kind: 'report-membership',
        signal: target.signal,
        isCurrent: selectionCurrent,
      });
      if (value.status !== 'ready') return null;
      reportMembership = apiOptionOwner(value.option)?.isCurrent;
      if (!reportMembership?.()) return null;
    }
    if (
      value.status !== 'ready' ||
      (!value.remoteProcessing && domain !== 'medical-search') ||
      (analysisPhotoUse(purpose) &&
        (slot !== 'conversation' ||
          domain !== 'model' ||
          !canDiscloseAnalysisPhoto(value.option))) ||
      (purpose === directPhotoConsentScope.purpose &&
        (slot !== 'conversation' ||
          domain !== 'model' ||
          !canDiscloseDirectPhoto(value.option))) ||
      (isSelectedFilePurpose(purpose) &&
        (slot !== 'conversation' ||
          domain !== 'model' ||
          !disclosedFileTransfer(value.option)))
    )
      return null;
    selected = {
      providerId: value.provider.id,
      modelId: value.modelId,
      recipient: value.recipient,
    };
  }
  if (
    target.selected &&
    (target.selected.providerId !== selected.providerId ||
      target.selected.modelId !== selected.modelId)
  )
    return null;
  const credential = await settingsConsentCredential(selected.providerId);
  if (!credential || !selectionCurrent()) return null;
  const expected =
    domain === 'medical-search'
      ? {
          providerId: 'europe-pmc',
          modelId: 'public-medical-search',
          recipient: 'Europe PMC',
        }
      : domain === 'public-web'
        ? {
            ...selected,
            recipient: t('externalMedicalEvidence.publicSearchRecipient', {
              recipient: selected.recipient,
            }),
          }
        : selected;
  if (
    target.providerId !== expected.providerId ||
    target.modelId !== expected.modelId ||
    target.recipient !== expected.recipient
  )
    return null;
  const owner = settingsConsentAuthority(slot);
  const state = await owner.current();
  if (
    !state ||
    !credential.isCurrent() ||
    !selectionCurrent() ||
    reportMembership?.() === false ||
    target.signal.aborted
  )
    return null;
  const authorityCurrent = owner.witness(state.generation);
  return {
    slot,
    domain,
    identity: {
      ...expected,
      authorityGeneration: state.generation,
      credentialEpoch: credential.epoch,
    },
    subscribeInvalidation: listener => {
      const a = owner.subscribe(listener);
      const b = credential.subscribe(listener);
      const c =
        slot === 'voice'
          ? voiceSelectionMutation.subscribe(listener)
          : (slot === 'calendar'
              ? calendarModelStore
              : providerSelectionStore
            ).subscribeChanges(listener);
      return () => {
        a();
        b();
        c();
      };
    },
    permissionCurrent: () => credential.isCurrent() && authorityCurrent(),
    isCurrent: () =>
      !target.signal.aborted &&
      selectionCurrent() &&
      credential.isCurrent() &&
      reportMembership?.() !== false &&
      authorityCurrent(),
  };
}
