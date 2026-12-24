import {
  conversationSaveOwner,
  observeAnswerMemoryProviderOwner,
} from '../conversationAnswerMemoryProviderOwner';

type Args = Parameters<typeof conversationSaveOwner>;
type WatchedOwner = Parameters<typeof observeAnswerMemoryProviderOwner>[0];
const providerId = 'chatgpt-plan:synthetic';
const modelId = 'synthetic-model';
const selected = {
  status: 'ready',
  remoteProcessing: true,
  modelId,
  provider: { id: providerId, capabilities: { toolCalling: true } },
} as unknown as Args[0];

function fixture() {
  let live = true;
  const retired = new Set<Parameters<WatchedOwner['watch']>[0]>();
  const unwatch = jest.fn();
  const owner = {
    providerId,
    modelId,
    current: () => live,
    recheck: jest.fn(async () => true),
    watch(listener: Parameters<WatchedOwner['watch']>[0]) {
      retired.add(listener);
      return unwatch;
    },
  };
  return {
    owner,
    unwatch,
    setLive: (value: boolean) => {
      live = value;
    },
    retire: (reason?: 'app-left') =>
      retired.forEach(listener => listener(reason)),
  };
}

it('requires the live account and model of the selected provider and the voice turn it was captured for', () => {
  const { owner, setLive } = fixture();
  expect(
    conversationSaveOwner(selected, {
      templateProposalOwner: owner,
    }),
  ).toBe(owner);
  expect(
    conversationSaveOwner(selected, {
      templateProposalOwner: owner,
      expectedVoiceSelection: { providerId, modelId: 'other-model' },
    }),
  ).toBeUndefined();
  expect(
    conversationSaveOwner(selected, {
      templateProposalOwner: owner,
      expectedVoiceSelection: { providerId, modelId },
    }),
  ).toBe(owner);
  expect(
    conversationSaveOwner(
      { ...selected, modelId: 'different-model' },
      { templateProposalOwner: owner },
    ),
  ).toBeUndefined();
  expect(
    conversationSaveOwner(
      { ...selected, provider: { ...selected.provider, id: 'openai-api' } },
      { templateProposalOwner: owner },
    ),
  ).toBeUndefined();
  setLive(false);
  expect(
    conversationSaveOwner(selected, {
      templateProposalOwner: owner,
    }),
  ).toBeUndefined();
  expect(owner.recheck).not.toHaveBeenCalled();
});

it('an inactive-and-return owner cannot revive the same pending confirmation', async () => {
  const { owner, unwatch, setLive, retire } = fixture();
  let settled: (result: boolean) => void = () => {};
  owner.recheck.mockImplementationOnce(
    () =>
      new Promise<boolean>(resolve => {
        settled = resolve;
      }),
  );
  const signal = new AbortController().signal;
  const guard = observeAnswerMemoryProviderOwner(owner, signal);
  const pending = guard.recheck();
  setLive(false);
  retire();
  setLive(true);
  settled(true);
  await expect(pending).resolves.toBe(false);
  expect(guard.isCurrent()).toBe(false);
  await expect(guard.recheck()).resolves.toBe(false);
  expect(unwatch).toHaveBeenCalledTimes(1);
  guard.dispose();
  expect(unwatch).toHaveBeenCalledTimes(1);
});

it.each([
  ['the app is left and opened again', 'app-left', true],
  ['the model changes and returns', undefined, false],
] as const)('an open question when %s', async (_change, reason, valid) => {
  const { owner, setLive, retire } = fixture();
  const { signal } = new AbortController();
  const guard = observeAnswerMemoryProviderOwner(owner, signal);
  // An archived answer is guarded by a second observer of the same owner.
  const outer = observeAnswerMemoryProviderOwner(owner, signal);
  const approved = guard.ask(async () => {
    setLive(false);
    retire(reason);
    expect(guard.isCurrent()).toBe(false);
    setLive(true);
    return true;
  });
  await expect(approved).resolves.toBe(true);
  await expect(guard.recheck()).resolves.toBe(valid);
  expect(outer.isCurrent()).toBe(valid);
  // The answer is given: from now on leaving the app ends the save.
  retire('app-left');
  expect(guard.isCurrent()).toBe(false);
  outer.dispose();
});
