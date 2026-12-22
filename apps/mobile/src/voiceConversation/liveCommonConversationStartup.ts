import { startLiveCommonHealthTiming } from './liveCommonHealthTiming';
import { prepareLiveConversationSearch } from './liveConversationSearch';
import { AppState } from 'react-native';
import {
  liveCommonConversationRun,
  type LiveCommonConversationPort,
} from './liveCommonConversationRun';
import { liveSpokenRequests } from './liveSpokenRequests';
import type { LiveVoiceTransport } from '../providers/selection/liveVoiceTransport';
import type { VoiceState } from './voiceTurn';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { loadLiveResponsesSettings } from '../voiceSettings/liveResponsesSettings';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from './createLiveCommonHealthPort';
import {
  nativeLiveCommonConversation,
  type LiveCommonRegistration,
} from './nativeLiveCommonConversation';

export function liveCommonConversationStartup() {
  const native = nativeLiveCommonConversation();
  const protection = native ? conversationExecutionNative() : null;
  let prepared:
    | {
        callId: string;
        registration: LiveCommonRegistration;
        port: ReturnType<typeof createLiveCommonHealthPort>;
      }
    | undefined;
  let stopProtection: (() => void) | undefined;
  let epoch = 0;
  const spoken = liveSpokenRequests();
  const retire = () => {
    epoch += 1;
    spoken.clear();
    prepared = undefined;
    stopProtection?.();
    stopProtection = undefined;
  };
  return {
    retire,
    observeTranscript: spoken.observe,
    port: () => prepared?.port,
    registration(callId: string) {
      return prepared?.callId === callId && prepared.port.current()
        ? prepared.registration
        : undefined;
    },
    async prepare(
      callId: string,
      credentialEpoch: string,
      ownsCall: () => boolean,
      toolOwnerCurrent: () => boolean,
      cancelCurrent: () => void,
    ) {
      retire();
      const captured = epoch;
      let locked = false;
      let protectionEpoch = 0;
      const owns = () => epoch === captured && ownsCall();
      const protectedOwner = () => owns() && !locked;
      if (!native || !protection?.bridgeAvailable || !owns()) return;
      // A lock retires the pending challenge even if unlock races a held read.
      stopProtection = protection.subscribe(event => {
        if (
          epoch !== captured ||
          event.kind !== 'protectedData' ||
          event.available === !locked
        )
          return;
        locked = !event.available;
        ++protectionEpoch;
        if (locked) cancelCurrent();
      });
      const available = async () => {
        const checked = protectionEpoch;
        return (
          protectedOwner() &&
          (await protection.protectedDataAvailable()) === true &&
          protectedOwner() &&
          checked === protectionEpoch
        );
      };
      if (!(await available())) return;
      const grantLookup = startLiveCommonHealthTiming('grant_lookup');
      const [selection, witness] = await Promise.all([
        loadLiveResponsesSettings(credentialEpoch, 'tool-reproof'),
        native.readWitness(),
      ]);
      if (
        selection.kind !== 'active' ||
        !selection.commonToolsPolicy ||
        !selection.current() ||
        !witness ||
        // The native marker and the stored receipt name the same version.
        witness.policy !== selection.commonToolsPolicy ||
        witness.credentialEpoch !== credentialEpoch ||
        witness.credentialEpoch !== selection.credentialEpoch ||
        witness.backendModel !== selection.nativeGrant.backendModel ||
        witness.generation !== selection.nativeGrant.generation ||
        witness.grantID !== selection.nativeGrant.grantID ||
        !(await available()) ||
        !selection.current()
      )
        return;
      grantLookup();
      const current = () => owns() && selection.current();
      const search = await prepareLiveConversationSearch(
        witness.policy,
        current,
      );
      if (!current()) return;
      const registration = canonicalLiveCommonRegistration(
        witness,
        search?.tools.map(tool => tool.id),
      );
      prepared = {
        callId,
        registration,
        port: createLiveCommonHealthPort({
          native,
          registration,
          settings: selection,
          search,
          current,
          toolOwnerCurrent: () => protectedOwner() && toolOwnerCurrent(),
          protectedDataAvailable: available,
          spoken,
          openData: () => {
            const { openAiFeatureLocalData } =
              require('../aiFeatures/integration/localData') as typeof import('../aiFeatures/integration/localData');
            return openAiFeatureLocalData();
          },
        }),
      };
    },
  };
}

/** Associate prepared V3 authority with the same ID the production audio
 * session is about to open; late credentials can never revive a stopped call. */
export function bindLiveCommonConversationStartup(input: {
  readonly confirm?: typeof import('../ragConversation/confirmHistorySave').confirmHistorySave;
  readonly reportUnsaved?: () => void;
  readonly injected?: LiveCommonConversationPort;
  readonly conversation?: import('./liveGeneratedTargets').LiveConversation;
  readonly readState: () => VoiceState | undefined;
  readonly ownsSystemCall: (id: string) => boolean;
  readonly current: () => boolean;
  readonly credentials: LiveVoiceTransport['credentials'];
}) {
  const startup = liveCommonConversationStartup();
  // Background access requires the current, native-owned CallKit audio call.
  // Neither a retained React screen nor a synthetic AppState can renew it.
  const toolOwnerCurrent = (id: string) => {
    const state = input.readState();
    const phase = AppState.currentState;
    return (
      state?.identity?.turnId === id &&
      input.current() &&
      ['listening', 'processing', 'speaking'].includes(state.phase) &&
      (phase === 'active' ||
        ((phase === 'inactive' || phase === 'background') &&
          input.ownsSystemCall(id)))
    );
  };
  const run = liveCommonConversationRun(
    () => input.injected ?? startup.port(),
    () => {
      const id = input.readState()?.identity?.turnId;
      return Boolean(id && toolOwnerCurrent(id));
    },
    input.confirm,
    input.conversation,
    input.reportUnsaved,
  );
  return {
    cancelCurrent: run.cancelCurrent,
    registration: startup.registration,
    observeTranscript: startup.observeTranscript,
    async credentials(id: string) {
      const result = await input.credentials();
      const owns = () =>
        input.readState()?.identity?.turnId === id &&
        input.current() &&
        result.catalogCurrent?.() !== false;
      if (id && owns()) {
        if (!input.injected)
          await startup
            .prepare(
              id,
              result.credentialEpoch,
              owns,
              () => toolOwnerCurrent(id),
              run.cancelCurrent,
            )
            .catch(() => undefined);
        if (owns()) run.attach(id);
      }
      if (result.catalogCurrent?.() === false)
        throw new Error('Live model availability must be refreshed');
      return result;
    },
    retire() {
      startup.retire();
      run.retire();
    },
  };
}
