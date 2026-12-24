import { act, waitFor } from '@testing-library/react-native';
import { NativeModules, Platform } from 'react-native';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import {
  parseMaterial,
  readCoverageMaterial,
} from '../../healthEvidence/healthContext/testSupport/coverageMaterial';
import {
  coverageWindow,
  seedCoverageRecords,
} from '../../healthEvidence/healthContext/testSupport/coverageRecords';
import { HEALTH_CONTEXT_TOPICS } from '../../healthEvidence/healthContext/types';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import {
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';
import {
  fixture,
  mockAllowedLiveRead,
} from '../testSupport/liveResponsesProtectedFixture';

jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: async () => 'authorized',
    reviewRead: mockAllowedLiveRead,
    isAuthorizationCurrent: current,
  }),
}));

// The tool binding, the read, the payload and the settlement are the ones of
// the app. Only the native end, the consent service and the records are made up.
test('a voice read of all topics delivers the same material within the limit', async () => {
  const storage = await fixture(database =>
    seedCoverageRecords(database, 'short'),
  );
  const { policy } = witness;
  const registration = canonicalLiveCommonRegistration({ ...witness, policy });
  const bridge = fakeLiveCommonNative();
  const priorNative = NativeModules.VoiceRealtimeModule;
  const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  NativeModules.VoiceRealtimeModule = bridge;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  const run = liveCommonConversationRun(
    () =>
      createLiveCommonHealthPort({
        native: nativeLiveCommonConversation()!,
        registration,
        settings: {
          kind: 'active',
          commonToolsPolicy: policy,
          current: () => true,
        } as Parameters<typeof createLiveCommonHealthPort>[0]['settings'],
        current: () => true,
        toolOwnerCurrent: () => true,
        protectedDataAvailable: async () => true,
        openData: async () => ({
          ...(await storage.openData()),
          resolveHealthContextWindow: async () => coverageWindow('short'),
        }),
      }),
    () => true,
  );
  try {
    run.attach('coverage-call');
    await act(async () =>
      emitFakeLiveReadyBatch('coverage-call', registration, 'coverage-turn', {
        name: 'local-health-context',
        args: JSON.stringify({ topics: HEALTH_CONTEXT_TOPICS }),
      }),
    );
    const settle = bridge.settleLiveCommonConversationResult;
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
    const bytes = settle.mock.calls[0]![2];
    expect(utf8ByteLength(bytes)).toBeLessThanOrEqual(8192);
    const { items } = JSON.parse(bytes) as { items: { content: string }[] };
    const { topics } = await readCoverageMaterial('short');
    expect(items.map(item => parseMaterial(item.content))).toEqual(
      HEALTH_CONTEXT_TOPICS.map(topic => topics[topic]),
    );
    expect(topics.sleep.sleep.recordCoverage.datesWithoutRecords).toBe(
      'none: every day of the period has a record',
    );
  } finally {
    run.retire();
    NativeModules.VoiceRealtimeModule = priorNative;
    Object.defineProperty(Platform, 'OS', priorPlatform);
    storage.close();
  }
});
