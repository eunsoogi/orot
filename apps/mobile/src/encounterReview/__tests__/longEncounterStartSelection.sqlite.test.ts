import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../../storage/secureDatabase';
import { consent } from '../__fixtures__/sqliteReview';
import {
  fixture,
  harness,
  recordingId,
} from '../__fixtures__/longReviewHarness';
import { EncounterReviewController } from '../controller';
import { createEncounterReviewService } from '../service';
import { encounterPageModel } from '../encounterPageModel';
import * as extraction from '../../agent/encounter/extraction';
import { installSelectedPlanPageBridge } from '../__fixtures__/selectedPlanPageBridge';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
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

// Transport discovery and issuer readiness differ, but neither permits submission here.
test.each([
  { bridgeInstalled: false, expectedStatus: 'transcript-too-long' },
  { bridgeInstalled: true, expectedStatus: 'unavailable' },
])(
  'stock Plan reports $expectedStatus without an issuer (bridge installed: $bridgeInstalled)',
  async ({ bridgeInstalled, expectedStatus }) => {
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
      expect(controller.state.status).toBe(expectedStatus);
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

test.each(['unsupported', 'plan-no-owner'] as const)(
  'no no-owner long remote execution: %s',
  async lane => {
    const { controller, calls } = await harness(9, lane);
    const authorize = jest.fn(async () => 'authorized' as const);
    const resolve = jest.mocked(resolveSelectedAiProvider);
    resolve.mockClear();
    try {
      await controller.start({ authorize });
      expect(controller.state.status).toBe('transcript-too-long');
      expect(resolve).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
      expect(calls()).toBe(0);
    } finally {
      controller.dispose();
    }
  },
);
