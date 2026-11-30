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

test('the stock selected Plan route cannot send long input without a native page issuer', async () => {
  const f = await harness(9, 'plan');
  const controller = new EncounterReviewController(
    recordingId,
    createEncounterReviewService(),
    jest.fn(),
  );
  try {
    await controller.start(consent);
    expect(controller.state.status).toBe('transcript-too-long');
    expect(f.calls()).toBe(0);
    expect(await fixture.rows()).toEqual([]);
  } finally {
    controller.dispose();
    f.controller.dispose();
  }
});
