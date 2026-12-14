import {
  bindMedGemmaMedicalSearchProvider,
  createMedGemmaPublicResultAdmission,
  freezeMedGemmaToolOffer,
  type OwnedMedGemmaMedicalSearch,
} from '../../agent/execution/ownedMedGemmaMedicalConsent';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type ToolCall,
} from '@orot/model-runtime';
import { europePmcConversationTool } from '../../aiFeatures/integration/explicitConversationLiteratureRoute';
import type { ProviderSelection } from '../selection/types';
import {
  isLocalMedGemmaSelection,
  LOCAL_MEDGEMMA_PROVIDER,
} from './localMedGemmaSelection';

type NativeReply =
  | { readonly status: 'pending'; readonly call: ToolCall }
  | {
      readonly status: 'verified-stop';
      readonly response: LanguageModelResponse;
    }
  | { readonly status: 'unavailable' };
/** Only the selected native owner may supply this port. A pending call is an
 * offer, not a permit. Resume consumes an already-issued native permit; no
 * graph result JSON or JS assertion is sent back to native as authority. */
export interface LocalMedGemmaPublicLiteratureSession {
  readonly selection: ProviderSelection;
  readonly medicalSearchOwner?: OwnedMedGemmaMedicalSearch;
  current(): boolean;
  subscribe(listener: () => void): () => void;
  start(
    request: LanguageModelRequest,
    signal: AbortSignal,
  ): Promise<NativeReply>;
  resume(signal: AbortSignal): Promise<NativeReply>;
  retire(): void;
}

export interface LocalMedGemmaPublicLiteraturePort {
  /** Admit a route-owned capability only; defer native allocation until start. */
  admit(
    selection: ProviderSelection,
  ): Promise<LocalMedGemmaPublicLiteratureSession | undefined>;
}

const unavailable = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected on-device tool session is unavailable.',
    retryable: false,
  });
function hasOnlyText(request: LanguageModelRequest) {
  return request.messages.every(
    message =>
      message.role === 'tool' ||
      typeof message.content === 'string' ||
      message.content.every(part => part.type === 'text'),
  );
}
function matchesGraphHandoff(
  request: LanguageModelRequest,
  expected: ToolCall,
) {
  const results = request.messages.filter(message => message.role === 'tool');
  const calls = request.messages.flatMap(message =>
    message.role === 'assistant' ? (message.toolCalls ?? []) : [],
  );
  return (
    results.length === 1 &&
    results[0]?.toolCallId === expected.id &&
    calls.length === 1 &&
    calls[0]?.id === expected.id &&
    calls[0].name === expected.name &&
    JSON.stringify(calls[0].arguments) === JSON.stringify(expected.arguments)
  );
}
/** One admitted public-literature call on one retained native model session.
 * Stock LangGraph remains responsible for schema, consent, freshness and search. */
export async function createSelectedLocalMedGemmaPublicLiterature(
  selection: ProviderSelection,
  port?: LocalMedGemmaPublicLiteraturePort,
  isSelectionCurrent: () => boolean = () => true,
): Promise<LanguageModelProvider | undefined> {
  if (!port || !isLocalMedGemmaSelection(selection)) return;
  let session: LocalMedGemmaPublicLiteratureSession | undefined;
  try {
    if (!isSelectionCurrent()) return;
    session = await port.admit(selection);
    if (
      session?.medicalSearchOwner?.publishNativePublicResult &&
      isLocalMedGemmaSelection(session.selection) &&
      session.current() &&
      isSelectionCurrent()
    ) {
      const publication = createMedGemmaPublicResultAdmission();
      return bindMedGemmaMedicalSearchProvider(
        boundPublicLiteratureProvider(session, isSelectionCurrent, publication),
        session,
        isSelectionCurrent,
        publication,
      );
    }
  } catch {
    // A thrown capability probe cannot select another model.
  }
  try {
    session?.retire();
  } catch {
    // The ineligible session was never exposed to the graph.
  }
  return;
}
function boundPublicLiteratureProvider(
  session: LocalMedGemmaPublicLiteratureSession,
  isSelectionCurrent: () => boolean,
  publication: ReturnType<typeof createMedGemmaPublicResultAdmission>,
): LanguageModelProvider {
  const controller = new AbortController();
  let phase: 'new' | 'pending' | 'closed' = 'new';
  let busy = false;
  let pendingCall: ToolCall | undefined;
  let unsubscribe: (() => void) | undefined;
  const signals = new Set<AbortSignal>();
  const retire = () => {
    if (phase === 'closed') return;
    phase = 'closed';
    publication.retire();
    pendingCall = undefined;
    for (const signal of signals) signal.removeEventListener('abort', retire);
    signals.clear();
    controller.abort();
    try {
      unsubscribe?.();
    } catch {
      // Native retirement still runs if the observer has already been removed.
    }
    try {
      session.retire();
    } catch {
      // The sticky closed phase still prevents further dispatch.
    }
  };
  const current = () => {
    try {
      return (
        !controller.signal.aborted && isSelectionCurrent() && session.current()
      );
    } catch {
      return false;
    }
  };
  const observe = (signal?: AbortSignal) => {
    if (!signal || signals.has(signal)) return;
    signals.add(signal);
    signal.addEventListener('abort', retire, { once: true });
    if (signal.aborted) retire();
  };

  return {
    kind: 'language-model',
    id: LOCAL_MEDGEMMA_PROVIDER,
    displayName: 'MedGemma 2',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    async generate(request, options) {
      if (busy || phase === 'closed') return unavailable();
      busy = true;
      let awaitingTool = false;
      try {
        observe(options?.signal);
        if (!current() || options?.midTurnSteering || !hasOnlyText(request))
          return unavailable();
        if (phase === 'new') {
          const release = session.subscribe(() => {
            if (!current()) retire();
          });
          if (!current()) {
            release();
            return unavailable();
          }
          unsubscribe = release;
          if (
            request.tools?.length !== 1 ||
            request.tools[0]?.name !== europePmcConversationTool ||
            request.messages.some(
              message =>
                message.role === 'tool' ||
                (message.role === 'assistant' &&
                  Boolean(message.toolCalls?.length)),
            )
          )
            return unavailable();
          const reply = await session.start(request, controller.signal);
          if (!current()) return unavailable();
          if (
            reply.status !== 'pending' ||
            !reply.call.id ||
            reply.call.name !== europePmcConversationTool
          )
            return unavailable();
          pendingCall = freezeMedGemmaToolOffer(reply.call);
          if (!publication.onToolAwait(pendingCall)) return unavailable();
          awaitingTool = true;
          phase = 'pending';
          return providerSuccess({
            text: '',
            toolCalls: [freezeMedGemmaToolOffer(pendingCall)],
            finishReason: 'tool_calls',
          });
        }
        if (
          !pendingCall ||
          !publication.acceptsResume(pendingCall.id) ||
          !matchesGraphHandoff(request, pendingCall)
        )
          return unavailable();
        // The shared Graph's result is deliberately not passed to resume.
        // The native session itself must already hold the exact approved replay permit.
        const final = await session.resume(controller.signal);
        if (!current() || final.status !== 'verified-stop')
          return unavailable();
        const response = final.response;
        return typeof response.text === 'string' &&
          response.text.trim() &&
          response.finishReason === 'complete' &&
          Array.isArray(response.toolCalls) &&
          response.toolCalls.length === 0 &&
          response.structuredOutput === undefined
          ? providerSuccess(response)
          : unavailable();
      } catch {
        return unavailable();
      } finally {
        if (!awaitingTool) retire();
        busy = false;
      }
    },
  };
}
