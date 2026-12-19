import { optionalNativeModule } from '../../../native/requireNativeModule';
import { settingsConsentCredential } from '../../../agent/execution/settingsConsentCredential';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { resolveMealPhotoDecisions } from '../mealPhotoDecisionsAdapter';

jest.mock('../../../native/requireNativeModule', () => ({
  optionalNativeModule: jest.fn(),
}));
jest.mock('../../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    classificationCredentials: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
  },
}));

const selected = { providerId: 'openai-api-decisions', modelId: 'gpt-6-luna' };
const modelReply = (choice = 'food') =>
  JSON.stringify({
    model: 'gpt-6-luna',
    answers: [{ type: 'choice', name: 'photo-1', choice }],
  });
const sendInput = (
  signal = new AbortController().signal,
  isCurrent = () => true,
) => ({
  jpegBase64s: ['/9j/4AA='],
  prompt: 'synthetic closed classification',
  signal,
  isCurrent,
});

function setup() {
  const postMealPhotos = jest.fn(async () => modelReply());
  const cancel = jest.fn();
  const accountCurrent = jest.fn(() => true);
  const credentialCurrent = jest.fn(() => true);
  const catalogCurrent = jest.fn(() => true);
  let invalidate = () => {};
  jest.mocked(optionalNativeModule).mockReturnValue({ postMealPhotos, cancel });
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 12 });
  jest
    .mocked(voiceSettingsStore.accountRevisionMatches)
    .mockImplementation(accountCurrent);
  jest
    .mocked(voiceSettingsStore.classificationCredentials)
    .mockResolvedValue('not-a-real-key');
  jest
    .mocked(voiceSettingsStore.loadMenuResponsesCatalogProof)
    .mockResolvedValue({
      ids: [selected.modelId],
      isCurrent: id => id === selected.modelId && catalogCurrent(),
      shutdownDate: () => undefined,
    });
  jest.mocked(settingsConsentCredential).mockResolvedValue({
    epoch: 'synthetic-only',
    isCurrent: credentialCurrent,
    subscribe: callback => {
      invalidate = () => {
        credentialCurrent.mockReturnValue(false);
        callback();
      };
      return () => {};
    },
  });
  return {
    postMealPhotos,
    cancel,
    accountCurrent,
    credentialCurrent,
    catalogCurrent,
    invalidate: () => invalidate(),
  };
}

async function resolved() {
  const ready = await resolveMealPhotoDecisions(selected, () => true);
  if (ready.status !== 'supported')
    throw Error('Fixture did not resolve a supported route');
  return ready;
}

beforeEach(() => jest.clearAllMocks());

test('uses closed Diet transport through the shared image model with bounded native output', async () => {
  const f = setup();
  const ready = await resolved();
  const reply = await ready.send(sendInput());
  expect(reply).toEqual({ status: 'text', text: '{"decisions":["food"]}' });
  expect(f.postMealPhotos).toHaveBeenCalledTimes(1);
  expect(voiceSettingsStore.classificationCredentials).toHaveBeenCalledWith(
    12,
    expect.anything(),
  );
  const [body, key, id] = f.postMealPhotos.mock.calls[0] as unknown as [
    string,
    string,
    string,
  ];
  expect(key).toBe('not-a-real-key');
  expect(id).toMatch(/^meal-photo-decisions-/);
  expect(JSON.parse(body).questions[0].name).toBe('photo-1');
  expect(body).not.toContain('synthetic closed classification');
});

test('unknown model or missing epoch never reaches a credential or native request', async () => {
  const f = setup();
  expect(
    await resolveMealPhotoDecisions(
      { ...selected, modelId: 'unknown' },
      () => true,
    ),
  ).toEqual({ status: 'unavailable' });
  jest.mocked(settingsConsentCredential).mockResolvedValue(null);
  expect(await resolveMealPhotoDecisions(selected, () => true)).toEqual({
    status: 'unavailable',
  });
  expect(voiceSettingsStore.classificationCredentials).not.toHaveBeenCalled();
  expect(f.postMealPhotos).not.toHaveBeenCalled();
});

test('changed account at the credential await never dispatches', async () => {
  const f = setup();
  const target = await resolved();
  jest
    .mocked(voiceSettingsStore.classificationCredentials)
    .mockImplementation(async () => {
      f.accountCurrent.mockReturnValue(false);
      return 'not-a-real-key';
    });
  expect(await target.send(sendInput())).toEqual({ status: 'cancelled' });
  expect(f.postMealPhotos).not.toHaveBeenCalled();
});

test('revocation while native transport is pending cancels exactly once and suppresses late reply', async () => {
  const f = setup();
  const target = await resolved();
  let began!: () => void;
  let complete!: (result: string) => void;
  const started = new Promise<void>(resolve => {
    began = resolve;
  });
  const pending = new Promise<string>(resolve => {
    complete = resolve;
  });
  f.postMealPhotos.mockImplementation(async () => {
    began();
    return pending;
  });
  const result = target.send(sendInput());
  await started;
  f.invalidate();
  complete(modelReply());
  expect(await result).toEqual({ status: 'cancelled' });
  expect(f.cancel).toHaveBeenCalledTimes(1);
  expect(f.postMealPhotos).toHaveBeenCalledTimes(1);
});

test('malformed choices never become judgments and provider refusal stays refusal', async () => {
  const f = setup();
  const target = await resolved();
  f.postMealPhotos.mockResolvedValueOnce(modelReply('unknown'));
  expect(await target.send(sendInput())).toEqual({
    status: 'failed',
    reason: 'unavailable',
  });
  f.postMealPhotos.mockResolvedValueOnce(
    JSON.stringify({
      model: selected.modelId,
      answers: [{ type: 'refusal', name: 'photo-1' }],
    }),
  );
  expect(await target.send(sendInput())).toEqual({
    status: 'failed',
    reason: 'refused',
  });
});

test('the held Diet route retires when its successful catalog no longer has the model', async () => {
  const f = setup();
  const ready = await resolved();
  f.catalogCurrent.mockReturnValue(false);
  expect(await ready.send(sendInput())).not.toMatchObject({ status: 'text' });
  expect(voiceSettingsStore.classificationCredentials).not.toHaveBeenCalled();
  expect(f.postMealPhotos).not.toHaveBeenCalled();
  expect(await resolveMealPhotoDecisions(selected, () => true)).toEqual({
    status: 'unavailable',
  });
});
