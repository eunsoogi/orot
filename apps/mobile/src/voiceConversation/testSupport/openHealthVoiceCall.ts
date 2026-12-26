import type { SqlDatabase } from '@orot/storage';
import { act, waitFor } from '@testing-library/react-native';
import {
  coverageWindow,
  type CoverageSize,
  seedCoverageRecords,
} from '../../healthEvidence/healthContext/testSupport/coverageRecords';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { liveCommonCatalog } from '../liveConversationReadCatalog';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import {
  emitFakeLiveCommonBatch,
  emitFakeLiveReadyBatch,
  witness,
} from './fakeLiveCommonNative';
import { installFakeLiveNative } from './installFakeLiveNative';
import { fixture } from './liveResponsesProtectedFixture';

/** What the person has allowed. `reviewed` counts the reads that asked. */
export const mockHealthConsent = { allowed: true, reviewed: 0 };
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: async () => 'authorized',
    reviewRead: async (review: {
      request: unknown;
      current: () => boolean;
    }) => {
      mockHealthConsent.reviewed += 1;
      return mockHealthConsent.allowed
        ? {
            status: 'allowed',
            current: review.current,
            request: review.request,
          }
        : { status: 'missing' };
    },
    isAuthorizationCurrent: current,
  }),
}));

export type HeardHealth = {
  readonly tool: string;
  readonly items: readonly { readonly content: string }[];
  readonly complete: boolean;
  readonly gaps: readonly string[];
  readonly unavailable?: true;
};

const tool = 'local-health-context';

/** One synthetic call. The tool binding, the read, the payload and the
 * settlement are the ones of the app. Only the native end, the consent service
 * and the records are made up. Without `size` nothing is recorded. */
export async function openHealthVoiceCall({
  size,
  seed,
  backendModel = witness.backendModel,
}: {
  readonly size?: CoverageSize;
  readonly seed?: (database: SqlDatabase) => Promise<void>;
  readonly backendModel?: string;
}) {
  const storage = await fixture(async database => {
    if (size) await seedCoverageRecords(database, size);
    await seed?.(database);
  });
  const { policy } = witness;
  const registration = canonicalLiveCommonRegistration({
    ...witness,
    backendModel,
  });
  const { bridge, begin, remove } = installFakeLiveNative();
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
          resolveHealthContextWindow: async () =>
            size ? coverageWindow(size) : null,
        }),
      }),
    () => true,
  );
  const callId = 'health-call';
  const settle = bridge.settleLiveCommonConversationResult;
  run.attach(callId);
  let turn = 0;
  const request = async (input: object, question?: string) => {
    const challenge = begin(`turn-${++turn}`);
    const call = { name: tool, args: JSON.stringify(input) };
    await act(async () =>
      turn === 1
        ? emitFakeLiveReadyBatch(callId, registration, challenge, call)
        : emitFakeLiveCommonBatch(
            callId,
            registration,
            challenge,
            undefined,
            undefined,
            call,
            question,
          ),
    );
  };
  /** The exact bytes that native gets for one read. */
  const receive = async (input: object, question?: string) => {
    const before = settle.mock.calls.length;
    await request(input, question);
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(before + 1));
    const bytes = settle.mock.calls[before]![2];
    expect(liveCommonCatalog(policy).acceptsResult(tool, bytes)).toBe(true);
    return bytes;
  };
  return {
    storage,
    settle,
    request,
    receive,
    ask: async (input: object, question?: string): Promise<HeardHealth> =>
      JSON.parse(await receive(input, question)),
    close() {
      run.retire();
      remove();
      storage.close();
    },
  };
}
