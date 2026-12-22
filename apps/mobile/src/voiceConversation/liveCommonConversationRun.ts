import {
  runLiveConversationTurn,
  type LiveMutation,
} from './runLiveConversationTurn';
import { runLiveSave, type LiveSave } from './runLiveSave';
import type { LiveStoredSaveResult } from './runLiveStoredSave';
import type { LiveConversation } from './liveGeneratedTargets';
import { observeLiveCallSaves } from './liveCallSaves';
import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import type { OwnedLiveGraphToolOptions } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../ragConversation/task';
import {
  isLiveCommonPolicy,
  type LiveCommonPolicy,
} from '../voiceSettings/liveResponsesSettingsIdentity';

type Graph = OwnedLiveGraphToolOptions<GroundedRagAnswer>;
type Result =
  | NonNullable<Awaited<ReturnType<typeof runLiveConversationTurn>>>
  | LiveStoredSaveResult;
export type LiveCommonTurn = Pick<
  Graph,
  | 'workflow'
  | 'owner'
  | 'utterance'
  | 'select'
  | 'nativeChallengeCurrent'
  | 'permitsExternalRead'
> & {
  readonly mutation?: LiveMutation;
  readonly save?: LiveSave;
  readonly queuedCurrent?: () => boolean;
  readonly nativeRetirement?: AbortSignal;
  readonly blockedRead?: () => string | undefined;
};

type SettlementResult = Result extends infer Owned
  ? Owned extends { call: infer Receipt }
    ? Omit<Owned, 'call'> & { readonly call: Omit<Receipt, 'args'> }
    : never
  : never;

/** Exposed only by the future exact verified native and new Settings pair.
 * This is not inferred from old v2 health support or enablement flags. */
export interface LiveCommonConversationPort {
  readonly commonToolsPolicy: LiveCommonPolicy;
  current(): boolean;
  cancelCurrent?(): void;
  protectedDataAvailable(): Promise<boolean>;
  subscribe(callId: string, accept: (turn: LiveCommonTurn) => void): () => void;
  prepareSettlement(
    result: SettlementResult,
    signal: AbortSignal,
  ): Promise<
    | undefined
    | {
        remoteCurrent(): boolean;
        settle(current: () => boolean): Promise<boolean | void>;
      }
  >;
}

/** The owning route enters the real Conversation graph only after exact live
 * capability and Settings use are ready. No missing receipt is treated as success. */
export function liveCommonConversationRun(
  resolvePort: () => LiveCommonConversationPort | undefined,
  ownerCurrent: () => boolean,
  confirm?: typeof import('../ragConversation/confirmHistorySave').confirmHistorySave,
  conversation?: LiveConversation,
  /** A save stored nothing and its result never reached the call. */
  reportUnsaved?: () => void,
) {
  let id: string | undefined;
  let active: object | undefined;
  let fromNative: (() => void) | undefined;
  let subscribedPort: LiveCommonConversationPort | undefined;
  let task: AbortController | undefined;
  let waiting: AbortController | undefined;
  let pending: { turn: LiveCommonTurn; admitted: () => void } | undefined;
  const admittedDelegations = new Set<string>();
  const cancelCurrent = () => {
    subscribedPort?.cancelCurrent?.();
    const running = task;
    task = undefined;
    waiting = undefined;
    pending = undefined;
    running?.abort();
  };
  const retire = () => {
    active = undefined;
    id = undefined;
    admittedDelegations.clear();
    cancelCurrent();
    subscribedPort = undefined;
    const close = fromNative;
    fromNative = undefined;
    close?.();
  };
  return {
    retire,
    cancelCurrent,
    attach(callId: string) {
      retire();
      const port = resolvePort();
      if (
        !port ||
        !isLiveCommonPolicy(port.commonToolsPolicy) ||
        !port.current()
      )
        return;
      id = callId;
      subscribedPort = port;
      const attachOwner = {};
      active = attachOwner;
      const saves = observeLiveCallSaves(callId);
      let sessionId: string | undefined;
      const start = (turn: LiveCommonTurn, admitted?: () => void) => {
        if (
          active !== attachOwner ||
          id !== callId ||
          !ownerCurrent() ||
          !port.current() ||
          turn.nativeRetirement?.aborted ||
          turn.owner.callId !== callId ||
          (sessionId !== undefined && sessionId !== turn.owner.sessionId)
        )
          return;
        const key = JSON.stringify([
          turn.owner.sessionId,
          turn.owner.delegationId,
          turn.owner.responseId,
        ]);
        if (admittedDelegations.has(key)) return;
        if (task) {
          if (
            waiting === task &&
            !pending &&
            sessionId === turn.owner.sessionId &&
            turn.queuedCurrent?.() === true
          )
            pending = {
              turn,
              // This is only the successor's own JS queue interval, not native
              // delivery or provider/audio time. Never publish cancelled waits.
              admitted: startLiveCommonHealthTiming('admission_queue'),
            };
          return;
        }
        sessionId = turn.owner.sessionId;
        admittedDelegations.add(key);
        const operation = new AbortController();
        // Only this admitted native challenge can cancel its local observation.
        const retireOperation = () => {
          operation.abort();
          if (task === operation) {
            task = undefined;
            waiting = undefined;
            pending = undefined;
          }
        };
        turn.nativeRetirement?.addEventListener('abort', retireOperation, {
          once: true,
        });
        task = operation;
        admitted?.();
        const current = () =>
          active === attachOwner &&
          id === callId &&
          task === operation &&
          !operation.signal.aborted &&
          ownerCurrent() &&
          port.current();
        let unsaved = false;
        const execute = async () => {
          if ((await port.protectedDataAvailable()) !== true || !current())
            return;
          const graph = { ...turn, signal: operation.signal, current };
          const protectedDataAvailable = () => port.protectedDataAvailable();
          const result = turn.save
            ? await runLiveSave({
                graph,
                save: turn.save,
                confirm,
                conversation,
                protectedDataAvailable,
                saves,
              })
            : await runLiveConversationTurn(
                graph,
                turn.mutation,
                confirm,
                protectedDataAvailable,
              );
          unsaved =
            result?.status === 'stored_save' && result.outcome === 'not_saved';
          if (
            // A graph fallback after a denied read is never a wire result.
            turn.blockedRead?.() ||
            !result ||
            !current() ||
            (await port.protectedDataAvailable()) !== true ||
            !current()
          )
            return;
          // A stock evidence reference stays a reference. No generic JSON
          // serialization of local records or automatic native result send.
          const call = result.call;
          const exact = {
            callId: call.callId,
            sessionId: call.sessionId,
            delegationId: call.delegationId,
            responseId: call.responseId,
            challengeId: call.challengeId,
            toolCallId: call.toolCallId,
            name: call.name,
          };
          const prepared = await port.prepareSettlement(
            { ...result, call: exact },
            operation.signal,
          );
          if (!prepared) return;
          const dispatchCurrent = () =>
            current() &&
            turn.nativeChallengeCurrent(result.call) &&
            prepared.remoteCurrent() &&
            turn.utterance.current() &&
            current();
          if (!dispatchCurrent()) return false;
          waiting = operation;
          return (await prepared.settle(dispatchCurrent)) === true;
        };
        const complete = (delivered: boolean) => {
          turn.nativeRetirement?.removeEventListener('abort', retireOperation);
          if (active !== attachOwner || task !== operation) return;
          task = undefined;
          waiting = undefined;
          const next = pending;
          pending = undefined;
          if (delivered && next?.turn.queuedCurrent?.() === true)
            start(next.turn, next.admitted);
        };
        const finish = (delivered: boolean) => {
          complete(delivered);
          if (unsaved && !delivered) reportUnsaved?.();
        };
        execute().then(
          value => finish(value === true),
          () => finish(false),
        );
      };
      fromNative = saves.closeWith(port.subscribe(callId, start));
    },
  };
}
