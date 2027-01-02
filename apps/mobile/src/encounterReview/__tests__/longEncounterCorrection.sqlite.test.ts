import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { NativeModules } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import { assertSyntheticGuidedApplePrompt } from '../testSupport/appleTranscriptPages';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { bindTranscriptCorrectionVisibility } from '../../storage/transcriptCorrectionVisibility';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { resolveSettingsConsentTarget } from '../../agent/execution/settingsConsentOwner';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/useInferenceConsent';
import { fixture, harness } from '../testSupport/longReviewHarness';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  isSettingsOnlyExecutionConsent: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentOwner', () => ({
  resolveSettingsConsentTarget: jest.fn(),
}));

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

test.each([
  ['local', 'regenerate'],
  ['pcc', 'regenerate'],
  ['local', 'regenerate-read'],
  ['pcc', 'regenerate-read'],
  ['local', 'lock'],
  ['pcc', 'revoke'],
  ['local', 'delete'],
  ['pcc', 'cancel'],
] as const)(
  'a %s long candidate review after a committed correction: %s',
  async (lane, mode) => {
    const started = gate();
    const model = gate();
    const f = await harness(9, lane);
    const alreadyRead = mode === 'regenerate-read';
    const original = await f.repository.transcripts.listForRecording(
      f.final.recordingSourceId,
    );
    // Make the already dispatched quotation unique, so its absence in every
    // subsequent wire is observable rather than inferred from segment IDs.
    if (alreadyRead)
      await f.repository.transcripts.correct(
        original[0]!.id,
        'Synthetic prior first candidate.',
        original[0]!.recordedAt,
      );
    const revisions = await f.repository.transcripts.listForRecording(
      f.final.recordingSourceId,
    );
    const initial = [
      ...new Map(revisions.map(row => [row.transcriptId, row])).values(),
    ];
    const target = alreadyRead ? initial[0]! : f.final;
    let current = initial;
    let corrected: TranscriptEvidenceSegment | undefined;
    if (lane === 'local') {
      const bridge = NativeModules.OrotAppleTranscriptPages;
      const open = bridge.open;
      const isCurrent = bridge.isCurrent;
      const snapshots = new Map<string, typeof initial>();
      bridge.open = async (operation: string, source: string) => {
        const receipt = await open(operation, source);
        if (!receipt) return null;
        snapshots.set(operation, current);
        return receipt;
      };
      bridge.isCurrent = (receipt: { operation: string }) =>
        isCurrent(receipt) && snapshots.get(receipt.operation) === current;
      bridge.readPage = async (
        receipt: { operation: string },
        index: number,
      ) => {
        const rows = snapshots.get(receipt.operation);
        if (!rows) return null;
        return {
          receipt,
          page: {
            segments: rows.slice(index * 8, index * 8 + 8),
            done: (index + 1) * 8 >= rows.length,
          },
        };
      };
    }
    f.ordinaryGenerate.mockImplementation(async request => {
      const call = f.ordinaryGenerate.mock.calls.length;
      if (call === 1) {
        if (lane === 'local')
          assertSyntheticGuidedApplePrompt(request, initial, 0);
        started.release();
        await model.wait;
      } else {
        expect(call).toBeLessThanOrEqual(3);
        if (lane === 'local')
          assertSyntheticGuidedApplePrompt(request, current, call - 2);
        const wire = JSON.stringify(request.messages);
        expect(wire).not.toContain(target.id);
        if (alreadyRead) expect(wire).not.toContain(target.text);
        if (call === (alreadyRead ? 2 : 3)) {
          expect(wire).toContain(corrected?.id);
          expect(wire).toContain(corrected?.text);
        }
      }
      const candidate =
        alreadyRead && call === 1
          ? target
          : call === (alreadyRead ? 2 : 3)
            ? corrected
            : undefined;
      return providerSuccess({
        text: JSON.stringify({
          type: 'result',
          value: {
            candidates: candidate
              ? [
                  {
                    kind: 'plan',
                    speaker: 'unknown',
                    text: candidate.text,
                    evidence: [
                      {
                        segmentId: candidate.id,
                        startOffset: 0,
                        endOffset: candidate.text.length,
                        quote: candidate.text,
                      },
                    ],
                  },
                ]
              : [],
          },
          citations: candidate ? [candidate.id] : [],
        }),
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    });
    let authorized = true;
    const subscribe = () => () => {};
    jest.mocked(isSettingsOnlyExecutionConsent).mockReturnValue(true);
    jest.mocked(settingsConsentCredential).mockResolvedValue({
      epoch: 'synthetic-credential',
      isCurrent: () => authorized,
      subscribe,
    });
    jest.mocked(resolveSettingsConsentTarget).mockResolvedValue({
      slot: 'conversation',
      domain: 'model',
      identity: {
        ...f.choice,
        recipient: 'synthetic-recipient',
        authorityGeneration: 'synthetic-generation',
        credentialEpoch: 'synthetic-credential',
      },
      isCurrent: () => authorized,
      subscribeInvalidation: subscribe,
    });
    const consent = {
      authorize: jest.fn(
        async (_: OutboundProcessingRequest) => 'authorized' as const,
      ),
      isAuthorizationCurrent: () => authorized,
      subscribeAuthorizationInvalidation: subscribe,
    };
    const pending = f.controller.start(consent);
    try {
      await Promise.race([
        started.wait,
        pending.then(() => {
          throw new Error('Review stopped before first dispatch');
        }),
      ]);
      expect(f.ordinaryGenerate).toHaveBeenCalledTimes(1);
      const owner = await openLocalAgentMemoryDatabase();
      const records = bindTranscriptCorrectionVisibility(
        f.repository,
        agentMemoryDatabaseFacade(owner),
      );
      corrected = await records.transcripts.correct(
        target.id,
        'Synthetic corrected candidate.',
        target.recordedAt,
      );
      expect(corrected.id).not.toBe(target.id);
      current = initial.map(row =>
        row.transcriptId === corrected!.transcriptId ? corrected! : row,
      );
      if (mode === 'lock')
        f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
      if (mode === 'revoke') authorized = false;
      if (mode === 'delete') {
        await f.repository.sourceRecords.delete(f.final.recordingSourceId);
        notifyLocalSourceDeleted('local', new Set([f.final.recordingSourceId]));
      }
      if (mode === 'cancel') f.controller.cancel();
      model.release();
      await pending;
      if (mode !== 'regenerate' && mode !== 'regenerate-read') {
        expect(f.controller.state.status).toBe(
          mode === 'cancel'
            ? 'cancelled'
            : mode === 'revoke'
              ? 'consent-denied'
              : 'unavailable',
        );
        expect(f.ordinaryGenerate).toHaveBeenCalledTimes(1);
        expect(f.controller.state.pending).toBeUndefined();
        expect(f.controller.state.candidates).toEqual([]);
        expect(await fixture.rows()).toEqual([]);
        return;
      }
      expect(f.controller.state.status).toBe('pending');
      expect(
        f.controller.state.pending?.segments.find(
          row => row.transcriptId === target.transcriptId,
        )?.id,
      ).toBe(corrected.id);
      expect(f.controller.state.candidates).toHaveLength(1);
      expect(f.controller.state.candidates[0]?.evidence[0]).toMatchObject({
        segmentId: corrected.id,
        quote: corrected.text,
      });
      expect(f.ordinaryGenerate).toHaveBeenCalledTimes(3);
      expect(await fixture.rows()).toEqual([]);
    } finally {
      model.release();
      await pending;
      f.controller.dispose();
    }
  },
);
