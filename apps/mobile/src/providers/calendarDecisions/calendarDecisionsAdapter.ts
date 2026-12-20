import type { CatalogDecisionsNativeMethods } from '../apiKey/closedDecisions/nativeMethods';
import { optionalNativeModule } from '../../native/requireNativeModule';
import {
  calendarDecisionsModelLabel,
  calendarDecisionsProviderLabel,
} from '../../calendarModelSettings/calendarDecisionsPresentation';
import { t } from '../../i18n';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import {
  calendarDecisionsModel,
  classifyCalendarDecisions,
} from '@orot/provider-openai';
import type { ProviderSelectionOption } from '../selection/types';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarCandidatesFromRequest } from './calendarDecisionsRequest';
import { CALENDAR_DECISIONS_PROVIDER_ID } from './calendarDecisionsIdentity';
import {
  openAiDecisionsWitnessIsCurrent,
  readOpenAiDecisionsWitness,
} from './openAiDecisionsCatalog';

interface NativeDecisionsTransport extends CatalogDecisionsNativeMethods {
  post(body: string, apiKey: string, requestId: string): Promise<string>;
  cancel(requestId: string): void;
  postMealPhotos?(
    body: string,
    apiKey: string,
    requestId: string,
  ): Promise<string>;
}
let sequence = 0;

// Both strict input purposes share one native module wrapper, not a transport fallback.
export function calendarDecisionsNativeTransport() {
  return optionalNativeModule<NativeDecisionsTransport>(
    'CalendarDecisionsTransport',
  );
}

/** No credentials enter settings/UI state. Consent and evidence freshness remain in the workflow. */
export function createCalendarDecisionsOption(
  modelId: string,
  expectedAccountRevision: number,
  inspectedCatalog?: () => boolean,
): ProviderSelectionOption {
  const transport = calendarDecisionsNativeTransport();
  const available =
    modelId === calendarDecisionsModel &&
    Number.isSafeInteger(expectedAccountRevision) &&
    expectedAccountRevision >= 0 &&
    Boolean(transport?.post && transport?.cancel);
  return {
    modelId,
    // Decisions is the service; preserve its documented model and stored identity.
    displayName: `${calendarDecisionsProviderLabel} ${calendarDecisionsModelLabel}`,
    privacyBoundary: 'selected-context-remote',
    availability: available
      ? { status: 'available' }
      : {
          status: 'unavailable',
          message: t('modelSettings.decisionsUnavailable'),
        },
    provider: {
      kind: 'language-model',
      id: CALENDAR_DECISIONS_PROVIDER_ID,
      displayName: calendarDecisionsProviderLabel,
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: true,
        toolCalling: false,
      },
      async generate(request, options) {
        if (!available || !transport || options?.signal?.aborted)
          return failure();
        const catalog =
          inspectedCatalog ??
          (await readOpenAiDecisionsWitness(expectedAccountRevision));
        const catalogCurrent = () =>
          openAiDecisionsWitnessIsCurrent(catalog, expectedAccountRevision);
        if (!catalogCurrent() || options?.signal?.aborted) return failure();
        const controller = new AbortController();
        const requestId = `calendar-decisions-${Date.now()}-${++sequence}`;
        let started = false;
        const cancel = () => {
          controller.abort();
          if (started) transport.cancel(requestId);
        };
        const unsubscribe = voiceSettingsStore.subscribe(() => {
          if (
            !voiceSettingsStore.accountRevisionMatches(expectedAccountRevision)
          )
            cancel();
        });
        options?.signal?.addEventListener('abort', cancel, { once: true });
        try {
          if (options?.signal?.aborted) cancel();
          const current = () => !controller.signal.aborted && catalogCurrent();
          const candidates = calendarCandidatesFromRequest(request);
          if (!current()) return failure();
          const apiKey = await voiceSettingsStore.classificationCredentials(
            expectedAccountRevision,
            controller.signal,
          );
          const value = await classifyCalendarDecisions(
            candidates,
            async body => {
              if (!current()) throw new Error('Cancelled');
              started = true;
              const response = await transport.post(body, apiKey, requestId);
              if (!current() || response.length > 262144)
                throw new Error('Unavailable');
              return JSON.parse(response) as unknown;
            },
            controller.signal,
          );
          // Pending writes settle before results can be published under a stale account.
          const account = await voiceSettingsStore.accountStatus();
          if (
            !current() ||
            account.revision !== expectedAccountRevision ||
            !account.connected
          )
            return failure();
          return providerSuccess({
            text: '',
            toolCalls: [],
            finishReason: 'complete',
            structuredOutput: {
              type: 'result',
              value,
              citations: candidates.map(candidate => candidate.candidateId),
            },
          });
        } catch {
          return failure();
        } finally {
          unsubscribe();
          options?.signal?.removeEventListener('abort', cancel);
        }
      },
    },
  };
}
function failure() {
  // Native/HTTP/storage errors may contain a credential or private title; never forward their text.
  return providerFailure({
    code: 'provider_unavailable',
    message: 'Calendar Decisions unavailable or account changed',
    retryable: false,
  });
}
