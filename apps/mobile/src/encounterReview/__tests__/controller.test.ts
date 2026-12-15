import { AppState } from 'react-native';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { EncounterReviewController } from '../controller';
import type { EncounterReviewService } from '../controller';
import type { EncounterPending } from '@orot/agent-runtime';

import { pending } from '../__fixtures__/pending';
const consent = { authorize: jest.fn() };
function setup() {
  const service: EncounterReviewService = {
    restore: jest.fn(async () => ({ status: 'pending' as const, pending })),
    start: jest.fn(async () => ({ status: 'pending' as const, pending })),
    decide: jest.fn(async () => ({
      status: 'saved' as const,
      recordIds: ['saved'],
    })),
  };
  const controller = new EncounterReviewController(
    'recording-a',
    service,
    jest.fn(),
  );
  return { controller, service };
}

test('restore and edits cannot approve; explicit save binds displayed original and edited selection', async () => {
  const { controller, service } = setup();
  await controller.restore();
  controller.edit('candidate-0', 'text', '검토한 약물 언급');
  expect(controller.state.pending).toEqual(pending);
  expect(service.start).not.toHaveBeenCalled();
  expect(service.decide).not.toHaveBeenCalled();
  await controller.decide('approve');
  expect(service.decide).toHaveBeenCalledWith(
    'recording-a',
    expect.objectContaining({
      pending,
      decision: 'approve',
      candidates: [{ ...pending.candidates[0], text: '검토한 약물 언급' }],
    }),
    expect.anything(),
  );
  expect(controller.state.status).toBe('saved');
});

test('exclusion and denial send no candidates and duplicate clicks cannot write twice', async () => {
  const { controller, service } = setup();
  await controller.restore();
  controller.toggle('candidate-0');
  const first = controller.decide('deny');
  await controller.decide('approve');
  await first;
  expect(service.decide).toHaveBeenCalledTimes(1);
  expect(service.decide).toHaveBeenCalledWith(
    'recording-a',
    expect.objectContaining({ decision: 'deny', candidates: [] }),
    expect.anything(),
  );
});

test('cancellation and late completion cannot claim a successful save', async () => {
  const { controller, service } = setup();
  let resolve!: (value: {
    status: 'pending';
    pending: EncounterPending;
  }) => void;
  jest.mocked(service.start).mockImplementation(
    () =>
      new Promise(done => {
        resolve = done;
      }),
  );
  const work = controller.start(consent);
  controller.cancel();
  resolve({ status: 'pending', pending });
  await work;
  expect(controller.state.status).toBe('cancelled');
  expect(service.decide).not.toHaveBeenCalled();
});

test('failed save cannot appear successful or keep actionable stale candidates', async () => {
  const { controller, service } = setup();
  await controller.restore();
  jest
    .mocked(service.decide)
    .mockRejectedValue(new Error('Transcript changed'));
  await controller.decide('approve');
  expect(controller.state.status).toBe('unavailable');
  expect(controller.state.pending).toBeUndefined();
});

test('an empty restored review preserves its checkpoint but cannot submit a decision', async () => {
  const { controller, service } = setup();
  const empty = { ...pending, candidates: [] };
  jest
    .mocked(service.restore)
    .mockResolvedValue({ status: 'pending', pending: empty });
  await controller.restore();
  expect(controller.state.pending).toEqual(empty);
  expect(controller.dirty).toBe(false);
  await controller.decide('approve');
  await controller.decide('deny');
  expect(service.decide).not.toHaveBeenCalled();
  expect(service.start).not.toHaveBeenCalled();
});

test('a queued retirement cannot clear a new presentation of the same review thread', async () => {
  const previous = new AbortController();
  const successor = new AbortController();
  const previousListeners = jest.spyOn(previous.signal, 'addEventListener');
  const previousRemoval = jest.spyOn(previous.signal, 'removeEventListener');
  const decide = jest.fn();
  const controller = new EncounterReviewController(
    'recording-a',
    {
      restore: jest
        .fn()
        .mockResolvedValueOnce({
          status: 'pending',
          pending,
          retireSignal: previous.signal,
        })
        .mockResolvedValueOnce({
          status: 'pending',
          pending,
          retireSignal: successor.signal,
        }),
      start: jest.fn(),
      decide,
    },
    jest.fn(),
  );

  try {
    await controller.restore();
    const oldSnapshot = controller.state.pending;
    const queued = previousListeners.mock.calls[0]?.[1];
    if (typeof queued !== 'function')
      throw new Error('Missing queued retirement callback');

    await controller.restore();
    const newSnapshot = controller.state.pending;
    expect(newSnapshot).not.toBe(oldSnapshot);
    expect(newSnapshot?.threadId).toBe(oldSnapshot?.threadId);
    expect(previousRemoval).toHaveBeenCalledWith('abort', queued);

    // Deliver a callback already captured before listener removal.
    queued.call(previous.signal, new Event('abort'));
    expect(controller.state.pending).toBe(newSnapshot);
    controller.toggle('candidate-0', newSnapshot);
    expect(controller.state.selected).not.toContain('candidate-0');

    successor.abort();
    expect(controller.state.status).toBe('pending');
    expect(controller.state.approvalRetired).toBe(true);
    expect(controller.state.pending).toBe(newSnapshot);
    expect(decide).not.toHaveBeenCalled();
  } finally {
    controller.dispose();
  }
});

test('app transitions retain edits and selection, but a new explicit review retires old gestures', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const move = installReportAppState();
  const { controller, service } = setup();
  jest.mocked(service.start).mockImplementation(async () => {
    const owner = new AbortController();
    return {
      status: 'pending' as const,
      pending,
      retireSignal: owner.signal,
      protectedReceipt: {
        confirm: () => !owner.signal.aborted,
        retire: () => owner.abort(),
      },
    };
  });
  try {
    await controller.start(consent);
    const old = controller.state.pending;
    const queuedPage = () => controller.ownsPending(old);
    expect(old).toBeDefined();
    controller.edit('candidate-0', 'text', '이전 편집', old);
    controller.toggle('candidate-0', old);
    for (const phase of [
      'inactive',
      'active',
      'inactive',
      'background',
      'active',
    ] as const) {
      await move(phase);
      expect(controller.state.pending).toBe(old);
      expect(controller.state.candidates[0]?.text).toBe('이전 편집');
      expect(controller.state.selected).not.toContain('candidate-0');
      expect(queuedPage()).toBe(phase === 'active');
    }
    expect(controller.state.status).toBe('pending');
    expect(service.start).toHaveBeenCalledTimes(1);
    expect(service.restore).not.toHaveBeenCalled();

    // A fresh review may reuse candidate IDs, but never the previous gesture.
    await controller.start(consent);
    expect(controller.state.pending).not.toBe(old);
    expect(queuedPage()).toBe(false);
    expect(controller.ownsPending(controller.state.pending)).toBe(true);
    await controller.decide('approve', old);
    expect(service.decide).not.toHaveBeenCalled();
    expect(controller.state.candidates).toEqual(pending.candidates);
    await controller.decide('approve');
    expect(service.decide).toHaveBeenCalledTimes(1);
    expect(controller.state.status).toBe('saved');
  } finally {
    controller.dispose();
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});
