import { pageToolExchange } from './pageToolExchange';
import { armPreparedPlanPage } from './armPreparedPlanPage';
import type {
  EncounterTranscript,
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type ToolCall,
} from '@orot/model-runtime';
import {
  encounterPageWire,
  type EncounterPageWire,
} from '../providers/encounterPages/encounterPageWire';

export type NativePlanPageEntry = Readonly<{
  operation: string;
  account: string;
  model: string;
  source: string;
  revisions: readonly Readonly<{ id: string; revision: number }>[];
  wire: EncounterPageWire;
}>;

export type NativePlanPageSubmission = Readonly<{
  stop: () => void;
  /** `cut` names a reply that ended at its output limit. Its text is not kept. */
  terminal: Promise<Readonly<{
    text: string;
    call?: ToolCall;
    cut?: true;
  }> | null>;
}>;

export interface PreparedNativePlanPage {
  /** Cancels both unarmed and queued native admission. */
  cancel(): void;
  admitAndSubmit():
    NativePlanPageSubmission | null | Promise<NativePlanPageSubmission | null>;
}

/** A native owner must independently prove the entry against its own current
 * approved source and selection and submit atomically. No ordinary response
 * bridge implements this interface; never adapt an async enqueue call to it. */
export interface NativeChatGPTEncounterPageOwner {
  prepare(
    entry: NativePlanPageEntry,
    signal: AbortSignal,
  ): Promise<PreparedNativePlanPage | null>;
}

/** Binds one stock authorized outbound page to one native submission. */
export function bindChatGPTPlanPageDispatch(input: {
  consent: ExecutionConsentPort;
  transcript: EncounterTranscript;
  operation: string;
  account: string;
  providerId: string;
  model: string;
  recipient: string;
  isCurrent: () => boolean;
  native: NativeChatGPTEncounterPageOwner;
}): {
  consent: ExecutionConsentPort;
  generate: LanguageModelProvider['generate'];
  dispose(): void;
} {
  const { consent, native, account, model, operation, recipient, providerId } =
    input;
  const source = input.transcript.sourceId;
  const revisions = Object.freeze(
    input.transcript.segments.map(({ id, revision }) =>
      Object.freeze({ id, revision }),
    ),
  );
  let approved: OutboundProcessingRequest | undefined;
  let wire: EncounterPageWire | undefined;
  const exchange = pageToolExchange();
  let snapshot: string | undefined;
  let outstanding: PreparedNativePlanPage | undefined;
  let attempted = false;
  // The runtime may send the request of a cut reply once more, never a third time.
  let cut = false;
  let repeated = false;
  let submitted = false;
  let retired = false;
  const active = () => {
    if (retired) return false;
    try {
      if (input.isCurrent()) return true;
    } catch {
      // An unavailable witness cannot become valid again within this page.
    }
    retired = true;
    return false;
  };
  const scope = (r: OutboundProcessingRequest) =>
    account.length > 0 &&
    revisions.length > 0 &&
    r.operationRunId === operation &&
    r.providerId === providerId &&
    r.modelId === model &&
    r.recipient === recipient &&
    r.remoteProcessing === true &&
    r.consentScope?.purpose === 'encounter_transcript_review' &&
    r.consentScope.policyVersion === 'single-recording-v1' &&
    r.consentScope.dataCategories.length === 1 &&
    r.consentScope.dataCategories[0] === 'selected_recording_transcript' &&
    r.allowedScope.sourceKinds.length === 1 &&
    r.allowedScope.sourceKinds[0] === 'personal_record' &&
    // The positional whole-page wire cannot enforce a narrower time grant.
    r.allowedScope.timeRange === undefined &&
    r.allowedScope.sourceIds?.length === 1 &&
    r.allowedScope.sourceIds[0] === source;
  const current = (r: OutboundProcessingRequest): boolean => {
    if (approved !== r) return false;
    try {
      const saved = JSON.stringify(r.payload);
      return Boolean(
        approved === r &&
        !r.signal.aborted &&
        active() &&
        scope(r) &&
        saved &&
        wire &&
        snapshot === saved &&
        consent.isAuthorizationCurrent?.(r) === true,
      );
    } catch {
      return false;
    }
  };
  const unavailable = () =>
    providerFailure({
      code: 'provider_unavailable',
      message: 'The selected transcript page is unavailable.',
      retryable: false,
    });
  return {
    dispose() {
      retired = true;
      outstanding?.cancel();
    },
    consent: {
      async authorize(r) {
        if (
          (attempted && !cut) ||
          !active() ||
          r.signal.aborted ||
          !scope(r) ||
          !consent.isAuthorizationCurrent ||
          !consent.subscribeAuthorizationInvalidation
        )
          return 'renewal_required';
        attempted = true;
        repeated = cut;
        cut = false;
        const projected = exchange.project(r.payload, repeated || undefined);
        const payload = projected && encounterPageWire(projected);
        snapshot = JSON.stringify(r.payload);
        if (!payload || (await consent.authorize(r)) !== 'authorized')
          return 'renewal_required';
        submitted = false;
        approved = r;
        wire = payload;
        return current(r) ? 'authorized' : 'renewal_required';
      },
      isAuthorizationCurrent: current,
      subscribeAuthorizationInvalidation(r, listener) {
        if (!current(r)) {
          listener();
          return () => {};
        }
        return consent.subscribeAuthorizationInvalidation!(r, () => {
          retired = true;
          listener();
        });
      },
    },
    async generate(request, options) {
      const signal = options?.signal;
      const saved = approved;
      try {
        if (
          !signal ||
          signal.aborted ||
          submitted ||
          (options.repeated === true) !== repeated ||
          !saved ||
          !wire ||
          options?.midTurnSteering ||
          !current(saved)
        )
          return unavailable();
        if (snapshot !== JSON.stringify(request) || !current(saved))
          return unavailable();
        // Preparing refreshes the selected account but cannot start Responses.
        // The exact original grant is live again before the opaque native arm.
        submitted = true;
        const prepared = await native.prepare(
          Object.freeze({ operation, account, model, source, revisions, wire }),
          signal,
        );
        if (!prepared) return unavailable();
        outstanding = undefined;
        if (signal.aborted || !current(saved)) {
          prepared.cancel();
          return unavailable();
        }
        const terminal = await armPreparedPlanPage(prepared, signal, () =>
          current(saved),
        );
        if (!terminal || signal.aborted || !current(saved))
          return unavailable();
        // Until the next request, leaving the page releases what native keeps for it.
        if (terminal.call || terminal.cut) outstanding = prepared;
        if (terminal.cut) {
          cut = !repeated;
          return providerFailure({
            code: 'output_length_limit',
            message: 'The reply reached its output limit.',
            retryable: false,
          });
        }
        if (terminal.call) {
          if (!wire.tools) return unavailable();
          const answer = {
            text: '',
            toolCalls: [terminal.call],
            finishReason: 'tool_calls' as const,
          };
          exchange.received(answer);
          attempted = false;
          return providerSuccess(answer);
        }
        return providerSuccess({
          text: terminal.text,
          toolCalls: [],
          finishReason: 'complete',
        });
      } catch {
        return unavailable();
      }
    },
  };
}
