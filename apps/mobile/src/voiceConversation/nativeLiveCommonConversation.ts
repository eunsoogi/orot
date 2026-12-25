import { NativeEventEmitter } from 'react-native';
import { optionalVoiceRealtimeModule } from './voiceRealtimeModule';
import type { LiveToolBatch, LiveToolCall } from '@orot/agent-runtime';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import type {
  LiveCommonRegistration,
  LiveCommonWitness,
} from './liveCommonRegistrationTypes';
export type {
  LiveCommonRegistration,
  LiveCommonWitness,
} from './liveCommonRegistrationTypes';
import { isLiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';

/** Native names the socket each batch arrived on. */
export type LiveCommonBatch = LiveToolBatch &
  Readonly<{ owner: Readonly<{ socketEpoch: string }> }>;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/u.test(value);
const generation = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const turnIdentity = (call: LiveToolCall) =>
  [
    call.callId,
    call.sessionId,
    call.delegationId,
    call.responseId,
    call.challengeId,
    call.toolCallId,
  ] as const;
function witness(raw: unknown): LiveCommonWitness | undefined {
  if (!record(raw)) return;
  const {
    policy,
    backendModel,
    credentialEpoch,
    grantID,
    generation: responseGeneration,
    voiceGeneration,
  } = raw;
  if (
    !isLiveCommonPolicy(policy) ||
    !identifier(backendModel) ||
    !generation(credentialEpoch) ||
    !generation(responseGeneration) ||
    !generation(voiceGeneration) ||
    grantID !== responseGeneration + '-model'
  )
    return;
  return {
    policy,
    backendModel,
    credentialEpoch,
    grantID,
    generation: responseGeneration,
    voiceGeneration,
  };
}
function liveCommonNativeModule() {
  const module = optionalVoiceRealtimeModule();
  if (
    module?.supportsLiveCommonConversationToolsV3 !== true ||
    typeof module.readLiveCommonConversationToolsWitness !== 'function' ||
    typeof module.attestLiveCommonConversationTurn !== 'function' ||
    typeof module.isLiveCommonConversationToolCurrent !== 'function' ||
    typeof module.claimLiveCommonConversationResult !== 'function' ||
    typeof module.retireLiveCommonConversationResult !== 'function' ||
    typeof module.settleLiveCommonConversationResult !== 'function' ||
    typeof module.reportLiveCommonConversationSave !== 'function'
  )
    return;
  return module;
}
export function hasLiveCommonConversationRuntime() {
  return Boolean(liveCommonNativeModule());
}
export function nativeLiveCommonConversation() {
  const module = liveCommonNativeModule();
  if (!module) return;
  const emitter = new NativeEventEmitter(module);
  const subscribe = (name: string, listener: (event: unknown) => void) =>
    emitter.addListener(name, listener);
  return {
    async readWitness() {
      return witness(await module.readLiveCommonConversationToolsWitness());
    },
    challenge(call: LiveToolCall) {
      return (
        module.isLiveCommonConversationToolCurrent(...turnIdentity(call)) ===
        true
      );
    },
    attestTurn(
      call: LiveToolCall,
      catalog: readonly (LiveCommonRegistration['tools'][number] & {
        canonicalId: string;
      })[],
    ) {
      return (
        module.attestLiveCommonConversationTurn(
          ...turnIdentity(call),
          JSON.stringify(catalog),
        ) === true
      );
    },
    claim(
      call: LiveToolCall,
      exactOutput: string,
      retireSource: (retire: () => void) => (() => void) | undefined,
    ) {
      const retire = () => {
        if (
          module.retireLiveCommonConversationResult(
            call.callId,
            call.challengeId,
          ) !== true
        )
          throw new Error('Native common result retirement unavailable');
      };
      const release = retireSource(retire);
      if (!release) return;
      try {
        if (
          module.claimLiveCommonConversationResult(
            call.callId,
            call.challengeId,
            exactOutput,
          ) === true
        )
          return () => {
            try {
              retire();
            } finally {
              release();
            }
          };
      } catch {
        /* There is no positive result authority. */
      }
      release();
    },
    async settle(call: LiveToolCall, exact: string | null) {
      return (
        (await module.settleLiveCommonConversationResult(
          call.callId,
          call.challengeId,
          exact,
        )) === true
      );
    },
    subscribe(
      callId: string,
      registration: LiveCommonRegistration,
      acceptsArguments: (name: string, args: string) => boolean,
      accept: (batch: LiveCommonBatch, refused?: boolean) => void,
      cancel: (challengeId: string) => void,
    ) {
      let activation: { sessionId: string; socketEpoch: string } | undefined;
      const stamp = stable(registration);
      const ready = subscribe('VoiceRealtimeCommonToolsReady', event => {
        if (
          activation ||
          !record(event) ||
          event.callId !== callId ||
          !identifier(event.sessionId) ||
          !identifier(event.socketEpoch) ||
          stable(event.registration) !== stamp
        )
          return;
        // A subscription stays bound to its first native activation.
        activation = {
          sessionId: event.sessionId,
          socketEpoch: event.socketEpoch,
        };
      });
      const batches = subscribe('VoiceRealtimeCommonToolBatch', event => {
        if (
          !activation ||
          !record(event) ||
          event.manifestRevision !== registration.manifestRevision ||
          !record(event.owner) ||
          !Array.isArray(event.calls) ||
          event.calls.length !== 1
        )
          return;
        const { sessionId } = activation;
        const { delegationId, responseId, socketEpoch } = event.owner;
        if (
          event.owner.callId !== callId ||
          event.owner.sessionId !== sessionId ||
          socketEpoch !== activation.socketEpoch ||
          !identifier(delegationId) ||
          !identifier(responseId)
        )
          return;
        const entry: unknown = event.calls[0];
        if (
          !record(entry) ||
          entry.callId !== callId ||
          entry.sessionId !== sessionId ||
          entry.delegationId !== delegationId ||
          entry.responseId !== responseId ||
          entry.socketEpoch !== socketEpoch ||
          !identifier(entry.challengeId) ||
          !identifier(entry.toolCallId) ||
          typeof entry.name !== 'string' ||
          !registration.tools.some(tool => tool.name === entry.name) ||
          typeof entry.args !== 'string'
        )
          return;
        const owner = Object.freeze({
          callId,
          sessionId,
          delegationId,
          responseId,
          socketEpoch,
        });
        const call = Object.freeze({
          ...owner,
          challengeId: entry.challengeId,
          toolCallId: entry.toolCallId,
          name: entry.name,
          args: entry.args,
        });
        accept(
          { owner, calls: [call] },
          !acceptsArguments(call.name, call.args),
        );
      });
      const cancelled = subscribe('VoiceRealtimeCommonToolCancelled', event => {
        if (
          record(event) &&
          event.callId === callId &&
          identifier(event.challengeId)
        )
          cancel(event.challengeId);
      });
      return () => {
        activation = undefined;
        ready.remove();
        batches.remove();
        cancelled.remove();
      };
    },
  };
}
