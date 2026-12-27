import { NativeModules } from 'react-native';
import {
  selectedPlanPageNativeOwner,
  type SelectedPlanPageBridge,
} from '../chatGPTPlanNativePageOwner';
import { armPreparedPlanPage } from '../armPreparedPlanPage';

const entry = Object.freeze({
  operation: 'generated:page:1',
  account: 'generated-account',
  model: 'generated-model',
  source: 'generated-recording',
  revisions: [{ id: 'generated-tail', revision: 2 }],
  wire: { instruction: 'i', transcript: 't', citations: 'c', schema: 's' },
});

function ownedBridge() {
  let owned = true;
  const bridge = {
    supportsSelectedEncounterPageOwnerV1: true as const,
    hasSelectedEncounterPageIssuer: jest.fn(async () => owned),
    prepareSelectedEncounterPage: jest.fn(async () => 'opaque-generated'),
    armSelectedEncounterPage: jest.fn(async () => owned),
    retireSelectedEncounterPage: jest.fn(async () => {
      owned = false;
    }),
    completeSelectedEncounterPage: jest.fn(
      async (): ReturnType<
        SelectedPlanPageBridge['completeSelectedEncounterPage']
      > => 'generated terminal',
    ),
  } satisfies SelectedPlanPageBridge;
  return { bridge, lose: () => (owned = false) };
}

test('stock absence and an ordinary bridge cannot supply native admission', () => {
  expect(NativeModules.OrotSelectedEncounterPageOwner).toBeUndefined();
  expect(selectedPlanPageNativeOwner()).toBeUndefined();
  expect(
    selectedPlanPageNativeOwner(NativeModules.OpenAIProviderModule),
  ).toBeUndefined();
});

test('keeps prepare inert and only attaches to an exact positive native arm', async () => {
  const { bridge } = ownedBridge();
  const signal = new AbortController().signal;
  const owner = selectedPlanPageNativeOwner(bridge)!;
  const prepared = (await owner.prepare(entry, signal))!;
  expect(bridge.prepareSelectedEncounterPage).toHaveBeenCalledWith(entry);
  expect(bridge.armSelectedEncounterPage).not.toHaveBeenCalled();
  await expect(
    armPreparedPlanPage(prepared, signal, () => true),
  ).resolves.toEqual({
    text: 'generated terminal',
  });
  await expect(prepared.admitAndSubmit()).resolves.toBeNull();
  expect(bridge.armSelectedEncounterPage).toHaveBeenCalledTimes(1);
  expect(bridge.completeSelectedEncounterPage).toHaveBeenCalledWith(
    'opaque-generated',
  );
});

test('a reply that ended at its output limit is named and not retired', async () => {
  const { bridge } = ownedBridge();
  bridge.completeSelectedEncounterPage.mockResolvedValueOnce({ cut: true });
  const signal = new AbortController().signal;
  const prepared = (await selectedPlanPageNativeOwner(bridge)!.prepare(
    entry,
    signal,
  ))!;
  await expect(
    armPreparedPlanPage(prepared, signal, () => true),
  ).resolves.toEqual({ text: '', cut: true });
  // Native keeps the request until the page is left or sent again.
  expect(bridge.retireSelectedEncounterPage).not.toHaveBeenCalled();
});

test('a registered bridge without its own issuer reports unavailable', async () => {
  const { bridge, lose } = ownedBridge();
  const owner = selectedPlanPageNativeOwner(bridge)!;
  await expect(owner.isReady()).resolves.toBe(true);
  lose();
  await expect(owner.isReady()).resolves.toBe(false);
  expect(bridge.prepareSelectedEncounterPage).not.toHaveBeenCalled();
});

test('native expiry or lock must return false even while the JS owner remains current', async () => {
  const { bridge, lose } = ownedBridge();
  const signal = new AbortController().signal;
  const prepared = (await selectedPlanPageNativeOwner(bridge)!.prepare(
    entry,
    signal,
  ))!;
  lose();
  await expect(
    armPreparedPlanPage(prepared, signal, () => true),
  ).resolves.toBeNull();
  expect(bridge.completeSelectedEncounterPage).not.toHaveBeenCalled();
  expect(bridge.retireSelectedEncounterPage).toHaveBeenCalledTimes(1);
});

test('Stop while native admission is queued retires and suppresses even a late arm', async () => {
  const { bridge } = ownedBridge();
  let release!: (value: boolean) => void;
  bridge.armSelectedEncounterPage.mockReturnValueOnce(
    new Promise(resolve => {
      release = resolve;
    }),
  );
  const abort = new AbortController();
  const prepared = (await selectedPlanPageNativeOwner(bridge)!.prepare(
    entry,
    abort.signal,
  ))!;
  const result = armPreparedPlanPage(prepared, abort.signal, () => true);
  expect(bridge.armSelectedEncounterPage).toHaveBeenCalledTimes(1);
  abort.abort();
  expect(bridge.retireSelectedEncounterPage).toHaveBeenCalledTimes(1);
  release(true);
  await expect(result).resolves.toBeNull();
  expect(bridge.completeSelectedEncounterPage).not.toHaveBeenCalled();
});
