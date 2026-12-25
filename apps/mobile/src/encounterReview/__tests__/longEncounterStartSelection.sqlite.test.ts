import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../../storage/secureDatabase';
import { consent } from '../testSupport/sqliteReview';
import {
  fixture,
  harness,
  recordingId,
} from '../testSupport/longReviewHarness';
import { EncounterReviewController } from '../controller';
import { createEncounterReviewService } from '../service';
import { encounterPageModel } from '../encounterPageModel';
import * as extraction from '../../agent/encounter/extraction';
import { installSelectedPlanPageBridge } from '../testSupport/selectedPlanPageBridge';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';

jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: async () => ({
    epoch: 'synthetic-credential',
    isCurrent: () => true,
    subscribe: () => () => {},
  }),
}));

test('a stock nine-segment start cannot adopt a later selection after the first local read', async () => {
  const f = await harness(9);
  let epoch = 0;
  const witness = jest
    .spyOn(providerSelectionStore, 'liveWitness')
    .mockImplementation(() => {
      const started = epoch;
      return () => started === epoch;
    });
  const storage = jest.mocked(openLocalStorage);
  const repository = await storage();
  let entered!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>(done => {
    entered = done;
  });
  const held = new Promise<void>(done => {
    release = done;
  });
  storage.mockImplementationOnce(async () => {
    entered();
    await held;
    return repository;
  });
  try {
    const original = f.controller.start(consent);
    await Promise.race([blocked, original]);
    epoch += 2; // A → B → A keeps the exact same final provider and model.
    release();
    await original;
    expect(f.controller.state.status).toBe('unavailable');
    expect(f.calls()).toBe(0);
    expect(await fixture.rows()).toEqual([]);
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    expect(f.controller.state.pending?.segments).toHaveLength(9);
    expect(f.controller.state.pending?.segments.at(-1)?.id).toBe(f.final.id);
    expect(f.calls()).toBe(2);
  } finally {
    release();
    witness.mockRestore();
    f.controller.dispose();
  }
});

// Both native readiness failures must stop before consent or submission.
test.each([false, true])(
  'stock Plan reports a failed request without an issuer (bridge installed: %s)',
  async bridgeInstalled => {
    const f = await harness(9, 'plan');
    const authorize = jest.fn(async () => 'authorized' as const);
    const restoreBridge = bridgeInstalled
      ? installSelectedPlanPageBridge(f.prepare, false)
      : undefined;
    const controller = new EncounterReviewController(
      recordingId,
      createEncounterReviewService(),
      jest.fn(),
    );
    try {
      await controller.start({ authorize });
      expect(controller.state.status).toBe('request-failed');
      expect(authorize).not.toHaveBeenCalled();
      expect(f.calls()).toBe(0);
      expect(f.prepare).not.toHaveBeenCalled();
      expect(f.ordinaryGenerate).not.toHaveBeenCalled();
      expect(await fixture.rows()).toEqual([]);
    } finally {
      restoreBridge?.();
      controller.dispose();
      f.controller.dispose();
    }
  },
);

test('the page dispatch rechecks the original selection after a successful async source check', async () => {
  const f = await harness(9);
  const selected = await resolveSelectedAiProvider();
  if (selected.status !== 'ready') throw new Error('Synthetic model missing.');

  // Isolate the provider adapter at the last await before its real generate.
  // The source check has already succeeded when the queued change lands.
  let current = true;
  const invoke = jest
    .spyOn(extraction, 'extractEncounterCandidates')
    .mockImplementation(async ({ model }) => {
      await model.provider.generate({ messages: [] });
      return [];
    });
  const page = encounterPageModel({
    sourceId: recordingId,
    executionId: 'generated-run',
    selected,
    consent,
    selectionCurrent: () => current,
  });
  const transcript = { sourceId: recordingId, segments: [] };
  const signal = new AbortController().signal;
  try {
    const stale = page(transcript, 0, () => Promise.resolve(true), signal);
    current = false;
    await expect(stale).rejects.toThrow(
      'The selected transcript page is unavailable.',
    );
    expect(f.ordinaryGenerate).not.toHaveBeenCalled();
    expect(await fixture.rows()).toEqual([]);

    current = true;
    await expect(
      page(transcript, 0, () => Promise.resolve(true), signal),
    ).resolves.toEqual([]);
    expect(f.ordinaryGenerate).toHaveBeenCalledTimes(1);
  } finally {
    invoke.mockRestore();
    f.controller.dispose();
  }
});

test.each([
  // An unknown saved pair cannot be used; the resolver is not needed for that.
  ['unsupported', 'model-unavailable', 0],
  // A usable model without its native page owner is not a model problem.
  ['plan-no-owner', 'request-failed', 1],
] as const)(
  'long review rejects %s before remote execution',
  async (lane, expectedStatus, resolved) => {
    const { controller, calls } = await harness(9, lane);
    const authorize = jest.fn(async () => 'authorized' as const);
    const resolve = jest.mocked(resolveSelectedAiProvider);
    resolve.mockClear();
    try {
      await controller.start({ authorize });
      expect(controller.state.status).toBe(expectedStatus);
      expect(resolve).toHaveBeenCalledTimes(resolved);
      expect(authorize).not.toHaveBeenCalled();
      expect(calls()).toBe(0);
    } finally {
      controller.dispose();
    }
  },
);

test('a page rejects invented continuations on both ordinary and protected routes', async () => {
  const f = await harness(17);
  const selected = await resolveSelectedAiProvider();
  if (selected.status !== 'ready') throw new Error('Synthetic model missing.');
  const first = {
    messages: [{ role: 'user' as const, content: 'synthetic page' }],
  };
  const continuation = {
    messages: [
      ...first.messages,
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'call-1', name: 'read', arguments: {} }],
      },
      { role: 'tool' as const, toolCallId: 'call-1', result: { excerpts: [] } },
    ],
  };
  const models: unknown[] = [];
  const invoke = jest
    .spyOn(extraction, 'extractEncounterCandidates')
    .mockImplementation(async ({ model }) => {
      models.push(model);
      await model.provider.generate(first);
      await model.provider.generate(continuation);
      await model.provider.generate(first);
      return [];
    });
  const transcript = { sourceId: recordingId, segments: [] };
  const signal = new AbortController().signal;
  try {
    const page = encounterPageModel({
      sourceId: recordingId,
      executionId: 'generated-run',
      selected,
      consent,
      selectionCurrent: () => true,
    });
    await expect(
      page(transcript, 0, () => Promise.resolve(true), signal),
    ).rejects.toThrow('The selected transcript page is unavailable.');
    expect(f.ordinaryGenerate).toHaveBeenCalledTimes(1);
    expect(models[0]).not.toHaveProperty('closedNativePage');

    const bound = encounterPageModel({
      sourceId: recordingId,
      executionId: 'generated-run',
      selected,
      consent,
      selectionCurrent: () => true,
      bindPage: () => true,
    });
    await expect(
      bound(transcript, 1, () => Promise.resolve(true), signal),
    ).rejects.toThrow('The selected transcript page is unavailable.');
    expect(f.ordinaryGenerate).toHaveBeenCalledTimes(2);
    expect(models[1]).not.toHaveProperty('closedNativePage');
  } finally {
    invoke.mockRestore();
    f.controller.dispose();
  }
});
