import { createLiveHealthProofLease } from '../../healthEvidence/healthContext/liveHealthProofLease';
import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { liveConversationReadCatalog } from '../liveConversationReadCatalog';
import type { fakeLiveCommonNative } from './fakeLiveCommonNative';
import { openLiveReadCall } from './liveReadCallFixture';

export const recordingToolName = 'local-saved-recording-transcript';
type Payload = {
  tool: string;
  items: { evidenceId: string; evidenceRevision: string; content: string }[];
  complete: boolean;
  unavailable?: true;
};

/** One synthetic call that may read saved recordings and nothing else. */
export async function withRecordingCall(
  data: AiFeatureLocalData,
  database: SqlDatabase,
  run: (call: {
    /** Sends one tool call; resolves with the settled result, if any. */
    say(request: string, input: Record<string, string>): Promise<Payload>;
    send(request: string, input: Record<string, string>): Promise<void>;
    bridge: ReturnType<typeof fakeLiveCommonNative>;
  }) => Promise<void>,
) {
  const noIO = async (): Promise<never> => {
    throw new Error('A recording read must not open another source');
  };
  const borrowLiveHealthProof = createLiveHealthProofLease(
    database,
    owner => owner === database,
  );
  const call = await openLiveReadCall({
    callId: 'owned-call',
    openData: async () => ({
      ...data,
      borrowLiveHealthProof,
      readHealthContext: noIO,
      summaryArtifactDiscovery: noIO,
      conversationArtifactDiscovery: noIO,
      researchArtifactDiscovery: noIO,
    }),
  });
  const args = (input: Record<string, string>) => ({
    query: 'synthetic transcript',
    ...input,
  });
  try {
    await run({
      bridge: call.bridge,
      send: (request, input) =>
        call.send(request, recordingToolName, args(input)),
      async say(request, input) {
        const bytes = await call.read(request, recordingToolName, args(input));
        // The JS result contract accepts exactly what the call sends.
        expect(
          liveConversationReadCatalog.acceptsResult(recordingToolName, bytes),
        ).toBe(true);
        return JSON.parse(bytes);
      },
    });
  } finally {
    call.close();
  }
}
