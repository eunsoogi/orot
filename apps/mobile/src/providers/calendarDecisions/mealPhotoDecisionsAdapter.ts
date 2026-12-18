import {
  CALENDAR_DECISIONS_PROVIDER_ID,
  isCalendarDecisionsSelection,
  isCalendarDecisionsProvider,
} from './calendarDecisionsIdentity';
import { calendarDecisionsNativeTransport } from './calendarDecisionsAdapter';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import {
  openAiDecisionsWitnessIsCurrent,
  readOpenAiDecisionsWitness,
} from './openAiDecisionsCatalog';
import { sendPhotosThroughModel } from '../../aiFeatures/integration/photoModelSend';
import type { ConversationPhotoInput } from '../../aiFeatures/integration/conversationModelPhotoInput';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../selection/types';
import { providerFailure } from '@orot/model-runtime';
import { prepareMealPhotoDecisions } from '@orot/provider-openai';
import type { ImageInputPort, ProviderError } from '@orot/model-runtime';
import {
  calendarDecisionsModelLabel,
  calendarDecisionsProviderLabel,
} from '../../calendarModelSettings/calendarDecisionsPresentation';

let sequence = 0;
function transport() {
  const bridge = calendarDecisionsNativeTransport();
  if (!bridge) return;
  const { postMealPhotos, cancel } = bridge;
  return typeof postMealPhotos === 'function' && typeof cancel === 'function'
    ? {
        postMealPhotos: postMealPhotos.bind(bridge),
        cancel: cancel.bind(bridge),
      }
    : undefined;
}

const dietDecisionOptions = new WeakMap<
  ProviderSelectionOption,
  () => boolean
>();

/** Build only from a fresh account-bound Decisions catalog entry. A Calendar
 * option or generic responses model with the same name cannot stand in. */
export function createMealPhotoDecisionsOption(
  modelId: string,
  revision: number,
  catalogCurrent: () => boolean,
): ProviderSelectionOption | undefined {
  const identity = { providerId: CALENDAR_DECISIONS_PROVIDER_ID, modelId };
  if (
    !isCalendarDecisionsSelection(identity) ||
    !transport() ||
    !openAiDecisionsWitnessIsCurrent(catalogCurrent, revision)
  )
    return;
  const option: ProviderSelectionOption = {
    modelId,
    displayName: calendarDecisionsModelLabel,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    recipient: 'OpenAI API',
    catalogGroup: {
      id: identity.providerId,
      title: calendarDecisionsProviderLabel,
    },
    provider: {
      id: identity.providerId,
      displayName: calendarDecisionsProviderLabel,
      kind: 'language-model',
      capabilities: {
        inputTypes: ['image'],
        streaming: false,
        structuredOutput: true,
        toolCalling: false,
      },
      async generate() {
        return providerFailure({
          code: 'unsupported_input',
          message: 'Use the closed meal photo classification route.',
          retryable: false,
        });
      },
    },
  };
  dietDecisionOptions.set(option, () =>
    openAiDecisionsWitnessIsCurrent(catalogCurrent, revision),
  );
  return option;
}

export function isMealPhotoDecisionsOption(
  option: ProviderSelectionOption,
): boolean {
  return dietDecisionOptions.get(option)?.() === true;
}

/** Explicit Settings Save may enroll a legacy key's opaque identity. It
 * still cannot grant day-photo access or obtain the key for inference. */
export async function prepareFeaturePhotoModelAccount(
  kind: 'diet' | 'menu',
  option: ProviderSelectionOption,
  current: () => boolean,
) {
  if (kind !== 'diet' || !isCalendarDecisionsProvider(option.provider.id))
    return current;
  const credential = await prepareMealPhotoDecisionsSelection(option, current);
  return () => current() && credential?.() === true;
}

async function prepareMealPhotoDecisionsSelection(
  option: ProviderSelectionOption,
  current: () => boolean,
) {
  if (!current() || !isMealPhotoDecisionsOption(option)) return;
  const credential = await settingsConsentCredential(option.provider.id, true);
  const owns = () =>
    !!credential?.isCurrent() && isMealPhotoDecisionsOption(option);
  return current() && owns() ? owns : undefined;
}

/** Only closed day-photo classification uses this API. It is not registered as
 * an account's general/direct photo port and cannot be picked for menu extraction. */
export async function resolveMealPhotoDecisions(
  selected: ProviderSelection,
  selectionCurrent: () => boolean,
): Promise<ConversationPhotoInput> {
  const bridge = transport();
  if (!bridge || !isCalendarDecisionsSelection(selected) || !selectionCurrent())
    return { status: 'unavailable' };
  const account = await voiceSettingsStore.accountStatus();
  if (!account.connected || !selectionCurrent())
    return { status: 'unavailable' };
  const catalogCurrent = await readOpenAiDecisionsWitness(account.revision);
  if (!catalogCurrent?.() || !selectionCurrent())
    return { status: 'unavailable' };
  const credential = await settingsConsentCredential(selected.providerId);
  const owns = () =>
    selectionCurrent() &&
    catalogCurrent() &&
    !!credential?.isCurrent() &&
    voiceSettingsStore.accountRevisionMatches(account.revision);
  if (!credential || !owns()) return { status: 'unavailable' };

  const port: ImageInputPort = {
    model: selected.modelId,
    destination: 'remote',
    async send({
      jpegBase64s,
      signal,
      isCurrent,
      beforeNativeStart,
      onFailure,
    }) {
      const controller = new AbortController();
      const id = `meal-photo-decisions-${Date.now()}-${++sequence}`;
      const current = () =>
        !controller.signal.aborted && !signal.aborted && owns() && isCurrent();
      let started = false;
      const cancel = () => {
        controller.abort();
        if (started) {
          try {
            bridge.cancel(id);
          } catch {
            /* The request remains locally retired. */
          }
        }
      };
      const report = (code: ProviderError['code']) => {
        if (!current()) return;
        try {
          onFailure?.({
            code,
            message: 'Photo classification unavailable',
            retryable: false,
          });
        } catch {
          /* Optional observation cannot modify request behavior. */
        }
      };
      if (!current()) return null;
      const request = prepareMealPhotoDecisions(jpegBase64s);
      if (!request) return null;
      const unsubscribe = credential.subscribe(cancel);
      signal.addEventListener('abort', cancel, { once: true });
      try {
        if (!current()) return null;
        let key: string;
        try {
          key = await voiceSettingsStore.classificationCredentials(
            account.revision,
            controller.signal,
          );
        } catch {
          report('credential_unavailable');
          return null;
        }
        if (!current() || beforeNativeStart?.() === false || !current())
          return null;
        started = true;
        const reply = await bridge.postMealPhotos(request.body, key, id);
        if (!current() || reply.length > 262_144) return null;
        const result = request.parse(JSON.parse(reply) as unknown);
        if (result.status === 'complete')
          return JSON.stringify({ decisions: result.decisions });
        if (result.status === 'refused') report('safety_refusal');
        else report('provider_unavailable');
        return null;
      } catch {
        report('provider_unavailable');
        return null;
      } finally {
        unsubscribe();
        signal.removeEventListener('abort', cancel);
      }
    },
  };
  return Object.freeze({
    status: 'supported',
    providerId: selected.providerId,
    modelId: selected.modelId,
    providerName: calendarDecisionsProviderLabel,
    modelName: calendarDecisionsModelLabel,
    recipient: 'OpenAI API',
    destination: 'remote',
    send: (input: Parameters<typeof sendPhotosThroughModel>[1]) =>
      sendPhotosThroughModel(port, {
        ...input,
        isCurrent: () => owns() && input.isCurrent(),
      }),
  } as const);
}
