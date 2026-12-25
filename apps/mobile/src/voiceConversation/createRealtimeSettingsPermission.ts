import {
  liveVoiceAudioPolicy,
  liveVoiceAudioPurpose,
  liveVoiceModelId,
  liveVoiceProviderId,
  liveVoiceRecipient,
} from '../agent/execution/liveVoiceSettingsIdentity';
import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';

/** A single run owns this lease. Native hosts may exercise the exact lifecycle with
 * a synthetic consent port; no authorization verdict is shared between calls. */
export function createRealtimeSettingsPermission(
  consent: ExecutionConsentPort,
  liveAudioOnly = false,
) {
  let active: {
    controller: AbortController;
    request: OutboundProcessingRequest;
    stop: () => void;
    parked: boolean;
    authorized: boolean;
  } | null = null;
  let refused = false;
  const stop = () => {
    const prior = active;
    active = null;
    refused = false;
    prior?.controller.abort();
    prior?.stop();
  };
  const refuse = () => {
    stop();
    refused = true;
  };
  return {
    consent,
    stop,
    park() {
      if (active?.authorized) active.parked = true;
      else stop();
    },
    current: () =>
      active !== null &&
      !active.parked &&
      consent.isAuthorizationCurrent?.(active.request) === true,
    /** The consent itself is missing or was withdrawn. A stopped, parked or
     * cancelled request says nothing about the consent. */
    denied: () =>
      refused ||
      (active !== null &&
        consent.isAuthorizationCurrent?.(active.request) !== true),
    async authorize(model: string, invalidated: () => void) {
      stop();
      if (liveAudioOnly && model !== liveVoiceModelId) return false;
      const controller = new AbortController();
      const request: OutboundProcessingRequest = {
        operationRunId: liveAudioOnly
          ? 'live-settings-session'
          : 'realtime-settings-session',
        providerId: liveAudioOnly ? liveVoiceProviderId : 'openai-realtime',
        modelId: model,
        recipient: liveAudioOnly ? liveVoiceRecipient : 'OpenAI Realtime API',
        remoteProcessing: true,
        consentScope: {
          purpose: liveAudioOnly ? liveVoiceAudioPurpose : 'realtime_audio',
          policyVersion: liveAudioOnly
            ? liveVoiceAudioPolicy
            : 'selected-realtime-v1',
          dataCategories: ['live_voice_audio', 'voice_conversation'],
        },
        allowedScope: { sourceKinds: liveAudioOnly ? [] : ['personal_record'] },
        payload: {
          messages: [
            { role: 'user', content: 'Live audio conversation session' },
          ],
        },
        signal: controller.signal,
      };
      const owner = {
        controller,
        request,
        parked: false,
        authorized: false,
        stop: () => {},
      };
      active = owner;
      try {
        if (
          (await consent.authorize(request)) !== 'authorized' ||
          active !== owner ||
          controller.signal.aborted
        ) {
          if (active === owner) refuse();
          return false;
        }
        owner.stop =
          consent.subscribeAuthorizationInvalidation?.(request, () => {
            if (active === owner) {
              refuse();
              invalidated();
            }
          }) ?? (() => {});
        if (active !== owner) owner.stop();
        const permitted =
          active === owner &&
          consent.isAuthorizationCurrent?.(request) === true;
        if (!permitted && active === owner) refuse();
        owner.authorized = permitted;
        return permitted;
      } catch {
        if (active === owner) refuse();
        return false;
      }
    },
  };
}
