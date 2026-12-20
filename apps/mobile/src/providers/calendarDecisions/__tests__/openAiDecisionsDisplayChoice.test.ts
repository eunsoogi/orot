import { calendarDecisionsModel } from '@orot/provider-openai';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import {
  openAiDecisionsWitnessIsCurrent,
  readOpenAiDecisionsDisplayChoice,
  readOpenAiDecisionsWitness,
} from '../openAiDecisionsCatalog';

jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { loadMenuResponsesCatalogProof: jest.fn() },
}));

const readCatalog = jest.mocked(
  voiceSettingsStore.loadMenuResponsesCatalogProof,
);

afterEach(() => readCatalog.mockReset());

test('returns only the exact calendar display model with its own live revision', async () => {
  const isCurrent = jest.fn(
    (model: string) => model === calendarDecisionsModel,
  );
  readCatalog.mockResolvedValueOnce({
    ids: ['unrelated-synthetic-model', calendarDecisionsModel],
    isCurrent,
    shutdownDate: () => undefined,
  });
  const choice = await readOpenAiDecisionsDisplayChoice(7);
  if (!choice) throw Error('Expected exact display catalog choice.');
  expect(readCatalog).toHaveBeenCalledWith(7);
  expect(Object.keys(choice).sort()).toEqual(['isCurrent', 'modelId']);
  expect(choice.modelId).toBe(calendarDecisionsModel);
  expect(openAiDecisionsWitnessIsCurrent(choice.isCurrent, 7)).toBe(true);
  expect(openAiDecisionsWitnessIsCurrent(choice.isCurrent, 8)).toBe(false);
  isCurrent.mockReturnValue(false);
  expect(openAiDecisionsWitnessIsCurrent(choice.isCurrent, 7)).toBe(false);
});

test('does not publish a preceding credential catalog after a replacement starts', async () => {
  type Catalog = Awaited<
    ReturnType<typeof voiceSettingsStore.loadMenuResponsesCatalogProof>
  >;
  let resolve!: (value: Catalog) => void;
  readCatalog.mockReturnValueOnce(
    new Promise<Catalog>(done => {
      resolve = done;
    }),
  );
  const waiting = readOpenAiDecisionsDisplayChoice(7);
  const settle = apiCredentialMutation.begin();
  try {
    resolve({
      ids: [calendarDecisionsModel],
      isCurrent: () => true,
      shutdownDate: () => undefined,
    });
    await expect(waiting).resolves.toBeUndefined();
  } finally {
    settle();
  }
});

test('unrelated listed models do not become a calendar choice', async () => {
  readCatalog.mockResolvedValueOnce({
    ids: ['unrelated-synthetic-model'],
    isCurrent: () => true,
    shutdownDate: () => undefined,
  });
  await expect(readOpenAiDecisionsDisplayChoice(7)).resolves.toBeUndefined();
});

test('a scheduled Decisions route can continue but cannot be newly selected', async () => {
  readCatalog.mockResolvedValue({
    ids: [calendarDecisionsModel],
    isCurrent: id => id === calendarDecisionsModel,
    shutdownDate: () => '2099-01-14',
  });
  await expect(readOpenAiDecisionsDisplayChoice(7)).resolves.toBeUndefined();
  expect((await readOpenAiDecisionsWitness(7))?.()).toBe(true);
});
