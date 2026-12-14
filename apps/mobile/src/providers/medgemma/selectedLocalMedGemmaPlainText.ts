import { invokeProductionRequest } from '@orot/agent-runtime';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import type { ProviderSelection } from '../selection/types';
import {
  isLocalMedGemmaSelection,
  LOCAL_MEDGEMMA_PROVIDER,
} from './localMedGemmaSelection';

type LiveOwner = {
  current(): boolean;
  subscribe(listener: () => void): () => void;
};

type OrdinarySession = LiveOwner & {
  readonly selection: ProviderSelection;
  generate(
    request: LanguageModelRequest,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly status: 'verified-stop';
        readonly response: LanguageModelResponse;
      }
    | { readonly status: 'interrupted' | 'unavailable' }
  >;
};

export type OrdinaryPreparedPort = {
  openSelectedPlainText(
    signal: AbortSignal,
  ): Promise<OrdinarySession | undefined>;
};

const unavailable = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected on-device text session is unavailable.',
    retryable: false,
  });

/** The port must be captured by the app from an authenticated native receipt.
 * A Settings presentation event, model identifier, or readiness Boolean cannot supply it.
 * This adapter is not a catalog entry and does not broaden shared model eligibility. */
export function createSelectedLocalMedGemmaPlainText(
  selection: ProviderSelection,
  owner: LiveOwner,
  prepared: OrdinaryPreparedPort,
): LanguageModelProvider | undefined {
  if (!isLocalMedGemmaSelection(selection)) return;
  let retired = false;
  let busy = false;
  const current = () => {
    try {
      if (!retired && !owner.current()) retired = true;
    } catch {
      retired = true;
    }
    return !retired;
  };
  if (!current()) return;
  return {
    kind: 'language-model',
    id: LOCAL_MEDGEMMA_PROVIDER,
    displayName: 'MedGemma 2',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: false,
    },
    async generate(request, options) {
      if (busy || options?.signal?.aborted || !current()) return unavailable();
      if (
        request.tools?.length ||
        request.toolChoice ||
        request.responseFormat ||
        options?.midTurnSteering ||
        request.messages.some(
          message =>
            message.role === 'tool' ||
            ('toolCalls' in message && Boolean(message.toolCalls?.length)) ||
            ('content' in message &&
              typeof message.content !== 'string' &&
              message.content.some(part => part.type !== 'text')),
        )
      )
        return providerFailure({
          code: 'unsupported_input',
          message: 'This adapter accepts only ordinary on-device text.',
          retryable: false,
        });
      const controller = new AbortController();
      const abort = () => controller.abort();
      let stopOwner: (() => void) | undefined;
      let stopSession: (() => void) | undefined;
      options?.signal?.addEventListener('abort', abort, { once: true });
      busy = true;
      try {
        stopOwner = owner.subscribe(() => {
          if (!current()) abort();
        });
        if (options?.signal?.aborted || !current() || controller.signal.aborted)
          return unavailable();
        const session = await prepared.openSelectedPlainText(controller.signal);
        if (
          !session ||
          !isLocalMedGemmaSelection(session.selection) ||
          !session.current() ||
          !current() ||
          controller.signal.aborted
        )
          return unavailable();
        let sessionRetired = false;
        const sessionCurrent = () => {
          if (!sessionRetired && !session.current()) sessionRetired = true;
          return !sessionRetired;
        };
        stopSession = session.subscribe(() => {
          try {
            if (!sessionCurrent()) abort();
          } catch {
            sessionRetired = true;
            abort();
          }
        });
        if (!sessionCurrent() || !current() || controller.signal.aborted)
          return unavailable();
        const result = await session.generate(request, controller.signal);
        if (!sessionCurrent() || !current() || controller.signal.aborted)
          return unavailable();
        if (result.status !== 'verified-stop') return unavailable();
        const response = result.response;
        if (
          typeof response.text !== 'string' ||
          !response.text.trim() ||
          !Array.isArray(response.toolCalls) ||
          response.toolCalls.length !== 0 ||
          response.finishReason !== 'complete' ||
          response.structuredOutput !== undefined
        )
          return providerFailure({
            code: 'malformed_response',
            message: 'The on-device terminal result could not be verified.',
            retryable: false,
          });
        return providerSuccess(response);
      } catch {
        return unavailable();
      } finally {
        options?.signal?.removeEventListener('abort', abort);
        try {
          stopSession?.();
        } catch {
          retired = true;
        }
        try {
          stopOwner?.();
        } catch {
          retired = true;
        }
        busy = false;
      }
    },
  };
}

/** Owned caller seam for the explicit ordinary composer action. No alternative
 * provider is resolved or dispatched when the exact selection is unavailable. */
export async function invokeSelectedLocalMedGemmaPlainText(
  selection: ProviderSelection,
  owner: LiveOwner,
  prepared: OrdinaryPreparedPort,
  request: LanguageModelRequest,
  signal?: AbortSignal,
): Promise<LanguageModelResponse | undefined> {
  if (signal?.aborted) return;
  const provider = createSelectedLocalMedGemmaPlainText(
    selection,
    owner,
    prepared,
  );
  if (!provider) return;
  return invokeProductionRequest(provider, request, signal);
}
