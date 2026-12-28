import { runLiveConversationTurn } from './runLiveConversationTurn';
import { runLiveSave } from './runLiveSave';
import type { LiveConversation } from './liveGeneratedTargets';
import { observeLiveCallSaves } from './liveCallSaves';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import type { LiveTurnResult } from './liveTurnResult';
import type {
  LiveCommonConversationPort,
  LiveCommonTurn,
} from './liveCommonConversationPort';
import { isLiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';
export type {
  LiveCommonConversationPort,
  LiveCommonTurn,
} from './liveCommonConversationPort';

/** The owning route enters the real Conversation graph only after exact live
 * capability and Settings use are ready. No missing receipt is treated as success. */
export function liveCommonConversationRun(
  resolvePort: () => LiveCommonConversationPort | undefined,
  ownerCurrent: () => boolean,
  confirm?: typeof import('../ragConversation/confirmHistorySave').confirmHistorySave,
  conversation?: LiveConversation,
  reportUnsaved?: () => void, // Nothing was saved and the call cannot say so.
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
  // A result that native already took is native's to cancel or finish. Retiring
  // it here after its first frame left would end the call instead of muting it.
  const mute = () => {
    if (task && waiting === task) pending = undefined;
    else cancelCurrent();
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
    mute,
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
      const saves = observeLiveCallSaves(callId, conversation);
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
        const reportSave = turn.save && saves.begin(turn.save.call.challengeId);
        let outcome: LiveSaveOutcome = 'not_saved';
        const execute = async () => {
          if ((await port.protectedDataAvailable()) !== true || !current())
            return;
          const graph = { ...turn, signal: operation.signal, current };
          const protectedDataAvailable = () => port.protectedDataAvailable();
          // From here a failure proves nothing; the save itself says the rest.
          outcome = 'unknown';
          const result: LiveTurnResult | undefined =
            turn.outsideConsent ??
            (turn.save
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
                ));
          if (result?.status === 'stored_save') outcome = result.outcome;
          unsaved = outcome === 'not_saved';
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
          if (!delivered) reportSave?.(outcome);
          if (unsaved && !delivered) reportUnsaved?.();
          turn.nativeRetirement?.removeEventListener('abort', retireOperation);
          if (active !== attachOwner || task !== operation) return;
          task = undefined;
          waiting = undefined;
          const next = pending;
          pending = undefined;
          if (delivered && next?.turn.queuedCurrent?.() === true)
            start(next.turn, next.admitted);
        };
        execute().then(
          value => complete(value === true),
          () => complete(false),
        );
      };
      fromNative = saves.closeWith(port.subscribe(callId, start));
    },
  };
}
