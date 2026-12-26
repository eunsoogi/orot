import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { widestLiveCommonPolicy } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { liveCommonConversationStartup } from '../liveCommonConversationStartup';
import { liveCommonCatalog } from '../liveConversationReadCatalog';
import { emitFakeLiveCommonBatch, witness } from './fakeLiveCommonNative';
import { installFakeLiveNative } from './installFakeLiveNative';

export type LookupAnswer = {
  readonly items: readonly { readonly content: string }[];
  readonly complete: boolean;
  readonly unavailable?: true;
};

/** Open one synthetic call through the shipped startup. `ask` sends one tool
 * request and gives what the voice model receives; it fails when the call
 * sends nothing. Import `mockLookupCallOwners` first. */
export async function openLookupCall() {
  const { bridge, begin, remove } = installFakeLiveNative();
  bridge.readLiveCommonConversationToolsWitness.mockResolvedValue({
    ...witness,
    policy: widestLiveCommonPolicy,
  });
  const startup = liveCommonConversationStartup();
  const live = () => true;
  const call = liveCommonConversationRun(() => startup.port(), live);
  const callId = 'owned-call';
  await startup.prepare(
    callId,
    witness.credentialEpoch,
    live,
    live,
    call.cancelCurrent,
  );
  const registration = startup.registration(callId);
  if (!registration) throw new Error('The call registered no tools.');
  call.attach(callId);
  DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
    callId,
    sessionId: 'native-session',
    socketEpoch: 'native-socket',
    registration,
  });
  let turn = 0;
  return {
    registration,
    async ask(name: string, input: object): Promise<LookupAnswer> {
      const bytes = await this.receive(name, JSON.stringify(input));
      expect(
        liveCommonCatalog(widestLiveCommonPolicy).acceptsResult(name, bytes),
      ).toBe(true);
      return JSON.parse(bytes);
    },
    /** The exact bytes for exact arguments, also when no tool ran. */
    async receive(name: string, args: string): Promise<string> {
      const settle = bridge.settleLiveCommonConversationResult;
      const before = settle.mock.calls.length;
      const challenge = begin(`challenge-${++turn}`);
      await act(async () => {
        emitFakeLiveCommonBatch(
          callId,
          registration,
          challenge,
          undefined,
          undefined,
          { name, args },
        );
      });
      try {
        await waitFor(() => expect(settle).toHaveBeenCalledTimes(before + 1), {
          timeout: 4000,
        });
      } catch {
        call.cancelCurrent();
        throw new Error(`The call sent no result of ${name}.`);
      }
      return settle.mock.calls[before]![2];
    },
    /** What the app does when the person stops the request. */
    cancel: () => call.cancelCurrent(),
    close() {
      call.retire();
      startup.retire();
      remove();
    },
  };
}
