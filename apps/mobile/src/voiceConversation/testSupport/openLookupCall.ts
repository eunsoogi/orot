import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, Platform } from 'react-native';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { widestLiveCommonPolicy } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { liveCommonConversationStartup } from '../liveCommonConversationStartup';
import { liveCommonCatalog } from '../liveConversationReadCatalog';
import {
  emitFakeLiveCommonBatch,
  fakeLiveCommonNative,
  witness,
} from './fakeLiveCommonNative';

export type LookupAnswer = {
  readonly items: readonly { readonly content: string }[];
  readonly complete: boolean;
  readonly unavailable?: true;
};

/** Open one synthetic call through the shipped startup. `ask` sends one tool
 * request and gives what the voice model receives; it fails when the call
 * sends nothing. Import `mockLookupCallOwners` first. */
export async function openLookupCall() {
  const bridge = fakeLiveCommonNative();
  bridge.readLiveCommonConversationToolsWitness.mockResolvedValue({
    ...witness,
    policy: widestLiveCommonPolicy,
  });
  let challenge = '';
  bridge.isLiveCommonConversationToolCurrent.mockImplementation(
    (_call, _session, _delegation, _response, id) => id === challenge,
  );
  const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  const removeBridge = installNativeModule('VoiceRealtimeModule', bridge);
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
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
      challenge = `challenge-${++turn}`;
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
      removeBridge();
      Object.defineProperty(Platform, 'OS', priorPlatform);
    },
  };
}
