import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import {
  optionalConversationExecutionModule,
  subscribeToOrdinaryLocalPresentationRetirement,
} from '../../ragConversation/conversationExecutionNativeModule';
import type { ProviderSelection } from '../selection/types';
import { prepareNativeMedGemmaTextRequest } from './nativeMedGemmaTextRequest';
import { createNativeMedGemmaToolWire } from './nativeMedGemmaToolWire';
import {
  isLocalMedGemmaSelection,
  LOCAL_MEDGEMMA_PROVIDER,
} from './localMedGemmaSelection';

type Owner = {
  current(): boolean;
  subscribe(listener: () => void): () => void;
};

const unavailable = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected on-device text session is unavailable.',
    retryable: false,
  });

const malformed = () =>
  providerFailure({
    code: 'malformed_response',
    message: 'The on-device terminal result could not be verified.',
    retryable: false,
  });

/** A presence check is not capability. Native verifies the selected scene and
 * signed runtime; every fresh open must independently confirm that witness. */
export async function nativeOrdinaryToolCallsAvailable() {
  try {
    const bridge = optionalConversationExecutionModule();
    return (await bridge?.ordinaryLocalToolCallsAvailable?.()) === true;
  } catch {
    return false;
  }
}

let nextCorrelation = 0;

/** Common model contract for the existing signed, selected native text worker.
 * Bridge discovery advertises a transport, not choice or permission to run. */
export function createNativeSelectedLocalMedGemmaProvider(
  selection: ProviderSelection,
  owner: Owner,
  toolCalling = false,
): LanguageModelProvider | undefined {
  const bridge = optionalConversationExecutionModule();
  if (
    !isLocalMedGemmaSelection(selection) ||
    !bridge?.openOrdinaryLocalText ||
    !bridge.runOrdinaryLocalText ||
    !bridge.cancelOrdinaryLocalText
  )
    return;
  const { providerId, modelId } = selection;
  const {
    openOrdinaryLocalText,
    runOrdinaryLocalText,
    cancelOrdinaryLocalText,
  } = bridge;
  let ownerRetired = false;
  const owned = () => {
    try {
      ownerRetired ||= !owner.current();
    } catch {
      ownerRetired = true;
    }
    return !ownerRetired;
  };
  if (!owned()) return;
  let busy = false;
  const toolWire = createNativeMedGemmaToolWire();
  return {
    kind: 'language-model',
    id: LOCAL_MEDGEMMA_PROVIDER,
    displayName: 'MedGemma 2',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling,
      ...(toolCalling ? { requestControls: ['maxOutputTokens'] as const } : {}),
    },
    async generate(request, options) {
      const prepared = prepareNativeMedGemmaTextRequest(request);
      const toolRequest =
        !prepared && toolCalling ? toolWire.prepare(request) : undefined;
      const input = prepared?.legacyText ?? prepared?.json ?? toolRequest?.json;
      if (!input || options?.midTurnSteering)
        return providerFailure({
          code: 'unsupported_input',
          message:
            'The selected on-device transport cannot carry this request.',
          retryable: false,
        });
      if (input.length > 16 * 1024 || utf8ByteLength(input) > 16 * 1024)
        return providerFailure({
          code: 'context_limit',
          message: 'The selected on-device text request exceeds 16 KiB.',
          retryable: false,
        });
      // A literal user string is never interpreted as the text-role envelope.
      const wire =
        prepared?.legacyText !== undefined
          ? input
          : Object.freeze({ messageEnvelope: input });
      if (busy || !owned() || options?.signal?.aborted) return unavailable();
      busy = true;
      const correlation = `medgemma-provider-${++nextCorrelation}`;
      let submitted = false;
      let stopped = false;
      let stopResult!: () => void;
      const stoppedResult = new Promise<undefined>(resolve => {
        stopResult = () => resolve(undefined);
      });
      const cancel = () => {
        if (!submitted) return;
        try {
          cancelOrdinaryLocalText.call(bridge, correlation);
        } catch {
          // No late reply may be consumed after local retirement.
        }
      };
      const retire = () => {
        if (stopped) return;
        stopped = true;
        stopResult();
        cancel();
      };
      const live = () => !stopped && !options?.signal?.aborted && owned();
      let unsubscribeNative: (() => void) | undefined;
      let unsubscribeOwner: (() => void) | undefined;
      try {
        options?.signal?.addEventListener('abort', retire, { once: true });
        unsubscribeNative = subscribeToOrdinaryLocalPresentationRetirement(
          bridge,
          retire,
        );
        unsubscribeOwner = owner.subscribe(() => {
          if (!owned()) retire();
        });
        if (!unsubscribeNative || !live()) return unavailable();

        submitted = true;
        const opening = openOrdinaryLocalText.call(bridge, correlation);
        const raw = await Promise.race([
          opening.then(value => {
            // An open acknowledgment can arrive after the initial cancellation.
            if (!live()) cancel();
            return value;
          }),
          stoppedResult,
        ]);
        if (
          !live() ||
          !raw ||
          typeof raw !== 'object' ||
          !('status' in raw) ||
          raw.status !== 'selected' ||
          !('token' in raw) ||
          typeof raw.token !== 'string' ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw.token) ||
          !('providerId' in raw) ||
          raw.providerId !== providerId ||
          !('modelId' in raw) ||
          raw.modelId !== modelId
        )
          return unavailable();

        if (
          toolRequest &&
          (!('ordinaryToolCalls' in raw) ||
            raw.ordinaryToolCalls !== true ||
            !toolRequest.claim())
        )
          return unavailable();

        const result = await Promise.race([
          runOrdinaryLocalText.call(bridge, correlation, raw.token, wire),
          stoppedResult,
        ]);
        if (!live()) return unavailable();
        if (
          result &&
          typeof result === 'object' &&
          'status' in result &&
          (result.status === 'unavailable' || result.status === 'cancelled')
        )
          return unavailable();
        if (toolRequest) {
          const response = toolWire.receive(result, correlation, toolRequest);
          if (response === 'required_tool_missing')
            return providerFailure({
              code: 'required_tool_missing',
              message: 'The required on-device tool was not called.',
              retryable: false,
            });
          return response ? providerSuccess(response) : malformed();
        }
        if (
          !result ||
          typeof result !== 'object' ||
          !('status' in result) ||
          result.status !== 'complete' ||
          !('text' in result) ||
          typeof result.text !== 'string' ||
          !result.text.trim()
        )
          return malformed();
        return providerSuccess<LanguageModelResponse>({
          text: result.text,
          toolCalls: [],
          finishReason: 'complete',
        });
      } catch {
        return unavailable();
      } finally {
        retire();
        options?.signal?.removeEventListener('abort', retire);
        busy = false;
        for (const unsubscribe of [unsubscribeOwner, unsubscribeNative]) {
          try {
            unsubscribe?.();
          } catch {
            // The exact invocation is already retired.
          }
        }
      }
    },
  };
}
