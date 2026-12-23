import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { encounterCanonical, SqliteCheckpointSaver } from '@orot/agent-runtime';
import { encounterApprovalReceiptKey } from '../../agent/encounter/encounterApprovalReceipt';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { openEncounterReviewSessions } from '../openSessions';
import { createEncounterReviewService } from '../service';
import {
  fixture,
  harness,
  recordingId,
} from '../testSupport/longReviewHarness';
import { consent } from '../testSupport/sqliteReview';

jest.mock('../../agent/polyfills', () => ({}));

const cases = [
  'committed and separate from provider selection',
  'source logically removed',
  'source physically removed',
  'new transcript revision',
  'current attempt replaced',
  'receipt deleted',
  'receipt points to a foreign approved record',
  'committed record removed',
  'committed record changed',
  'audio evidence removed',
  'text evidence changed',
] as const;

test.each(cases)('cold long approval stays fail-closed: %s', async mode => {
  const { controller, repository, final, calls } = await harness();
  try {
    await controller.start(consent);
    expect(controller.state.status).toBe('pending');
    const { threadId } = controller.state.pending!;
    await controller.decide('approve');
    expect(controller.state.status).toBe('saved');
    const [observation] = await repository.list('health_observation');
    const spans = await repository.list('evidence_span');
    const key = encounterApprovalReceiptKey(threadId);
    const receipt = (await repository.getSyncCheckpoint(key))!;
    expect(spans).toHaveLength(2);
    expect(JSON.parse(receipt.value).recordIds).toEqual([observation.id]);
    const { storage, discovery } =
      await openEncounterReviewSessions(recordingId);
    expect(
      await new SqliteCheckpointSaver(storage).getTuple({
        configurable: {
          thread_id: 'encounter:' + encodeURIComponent(threadId),
        },
      }),
    ).toBeUndefined();

    switch (mode) {
      case 'source logically removed':
        await new SqlCipherAgentMemoryStorage(
          fixture.database(),
        ).markSourceRemoved(recordingId);
        expect(await repository.sourceRecords.get(recordingId)).not.toBeNull();
        break;
      case 'source physically removed':
        await repository.sourceRecords.delete(recordingId);
        break;
      case 'new transcript revision':
        await repository.transcripts.correct(
          final.id,
          'Different synthetic text.',
          final.recordedAt,
        );
        break;
      case 'current attempt replaced':
        await discovery.begin();
        break;
      case 'receipt deleted':
        await fixture
          .database()
          .execute(
            'DELETE FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
            [key],
          );
        break;
      case 'receipt points to a foreign approved record': {
        const other = { ...observation, id: 'foreign-approved-observation' };
        await repository.put('health_observation', other);
        await repository.putSyncCheckpoint({
          ...receipt,
          value: encounterCanonical({
            ...JSON.parse(receipt.value),
            recordIds: [other.id],
          }),
        });
        break;
      }
      case 'committed record removed':
        await repository.delete('health_observation', observation.id);
        break;
      case 'committed record changed':
        await repository.put('health_observation', {
          ...observation,
          value: { kind: 'text', text: 'Changed local record.' },
        });
        break;
      case 'audio evidence removed':
        await repository.delete(
          'evidence_span',
          spans.find(span => span.locator?.kind === 'audio_time_range')!.id,
        );
        break;
      case 'text evidence changed':
        await repository.put('evidence_span', {
          ...spans.find(span => span.locator?.kind === 'text_range')!,
          text: 'Changed local evidence.',
        });
        break;
    }

    const before = {
      rows: await repository.list('health_observation'),
      spans: await repository.list('evidence_span'),
      receipt: await repository.getSyncCheckpoint(key),
      requests: consent.authorize.mock.calls.length,
    };
    controller.dispose();
    fixture.reopen();
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(guardedNativeDatabase(fixture.database()));
    jest.mocked(resolveSelectedAiProvider).mockClear();
    // Existing archive access does not depend on a currently connected model.
    // Any attempt to consult post-save external settings must fail this test.
    const selection = jest
      .spyOn(providerSelectionStore, 'load')
      .mockRejectedValue(
        new Error('Synthetic reading must not resolve a provider.'),
      );
    selection.mockClear();
    const cold = fixture.repository();
    const result = await createEncounterReviewService().restore(
      recordingId,
      new AbortController().signal,
    );
    expect(result).toEqual(
      mode === 'committed and separate from provider selection'
        ? { status: 'saved', recordIds: [observation.id] }
        : { status: 'unavailable' },
    );
    expect(selection).not.toHaveBeenCalled();
    expect(resolveSelectedAiProvider).not.toHaveBeenCalled();
    expect(calls()).toBe(2);
    expect(consent.authorize).toHaveBeenCalledTimes(before.requests);
    expect(await cold.list('health_observation')).toEqual(before.rows);
    expect(await cold.list('evidence_span')).toEqual(before.spans);
    expect(await cold.getSyncCheckpoint(key)).toEqual(before.receipt);
  } finally {
    controller.dispose();
  }
});

test('a second connection can retire a proved approval before publication', async () => {
  const { controller, repository, calls } = await harness();
  try {
    await controller.start(consent);
    await controller.decide('approve');
    expect(controller.state.status).toBe('saved');
    const [approved] = await repository.list('health_observation');
    controller.dispose();
    fixture.reopen();
    const reader = fixture.database();
    const mutation = fixture.openSecondConnection();
    let versionReads = 0;
    const witnessed = guardedNativeDatabase({
      async execute(sql, args) {
        if (sql === 'PRAGMA data_version' && ++versionReads === 2)
          await mutation.database.execute(
            'DELETE FROM health_observations WHERE id = ?',
            [approved.id],
          );
        return reader.execute(sql, args);
      },
      transaction: callback => reader.transaction(callback),
    });
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(witnessed);
    try {
      expect(
        await createEncounterReviewService().restore(
          recordingId,
          new AbortController().signal,
        ),
      ).toEqual({ status: 'unavailable' });
      expect(versionReads).toBe(2);
      expect(await fixture.repository().list('health_observation')).toEqual([]);
      expect(calls()).toBe(2);
    } finally {
      mutation.close();
    }
  } finally {
    controller.dispose();
  }
});

test('a committed short review still needs its exact LangGraph checkpoint', async () => {
  const { controller, synthetic } = fixture.controllerFor();
  try {
    await controller.start(consent);
    expect(controller.state.status).toBe('pending');
    const { sourceId, threadId } = controller.state.pending!;
    await controller.decide('approve');
    expect(controller.state.status).toBe('saved');
    const before = await fixture.repository().list('health_observation');
    const key = encounterApprovalReceiptKey(threadId);
    expect(await fixture.repository().getSyncCheckpoint(key)).not.toBeNull();
    const graphThread = 'encounter:' + encodeURIComponent(threadId);
    await fixture
      .database()
      .execute('DELETE FROM langgraph_checkpoints WHERE thread_id = ?', [
        graphThread,
      ]);
    controller.dispose();
    fixture.reopen();
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(guardedNativeDatabase(fixture.database()));
    const cold = fixture.controllerFor(false, false);
    await cold.controller.restore();
    expect(cold.controller.state.status).toBe('unavailable');
    expect(await fixture.repository().list('health_observation')).toEqual(
      before,
    );
    expect(synthetic.calls()).toBe(1);
    expect(cold.synthetic.calls()).toBe(0);
    cold.controller.dispose();
    expect(sourceId).toBe(cold.controller.sourceId);
  } finally {
    controller.dispose();
  }
});
