import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  saveInput,
  owner,
  cue,
  saveCombinations,
  additionalSaveInputs,
} from '../testSupport/conversationSaveCombinations';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';

const declared = Object.values(conversationToolDeclarations);
const actionIds = new Set<string>(
  declared.filter(tool => tool.kind === 'action').map(tool => tool.id),
);
const listed = (search?: boolean) =>
  declared
    .filter(
      ({ requires }) =>
        search || !(requires as readonly string[]).includes('search-consent'),
    )
    .map(tool => tool.id)
    .sort()
    .join();
const nothing = { status: 'nothing_to_act_on', reason: expect.any(String) };

async function saves(...args: Parameters<typeof saveInput>) {
  const {
    actions,
    ids: list,
    results,
  } = await prepareTextOffer(saveInput(...args));
  return { built: actions.sort(), list: list.sort().join(), results };
}

test('the ready request binds every save it has a target for', async () => {
  const ready = await saves({});
  expect(ready.list).toBe(listed());
  expect(ready.built).toEqual(
    [
      ids.ordinaryMemory,
      ids.statedMemory,
      ids.currentStatement,
      ids.visitQuestions,
    ].sort(),
  );
});

test.each([
  [
    'without a retained request',
    { retentionRequestId: undefined },
    {},
    [ids.statedMemory, ids.currentStatement],
  ],
  [
    'without a save confirmation',
    { confirmHistorySave: undefined },
    {},
    [ids.currentStatement],
  ],
  [
    'with a stale model owner',
    { templateProposalOwner: { ...owner, current: () => false } },
    {},
    [ids.ordinaryMemory, ids.currentStatement, ids.visitQuestions],
  ],
  [
    'with a statement cue',
    {},
    { question: cue },
    [ids.ordinaryMemory, ids.statedMemory, ids.visitQuestions],
  ],
  [
    'without a visit link admission',
    {},
    { admission: false },
    [ids.visitQuestions],
  ],
  [
    'when the ordinary memory cannot bind',
    { ordinaryMemorySidecarReady: () => false },
    {},
    [ids.ordinaryMemory],
  ],
] as const)(
  'a save with no target %s stays listed and answers its declared result',
  async (_case, observer, options, expected) => {
    const ready = await saves({});
    const result = await saves(observer as never, options);
    expect(result.list).toBe(ready.list);
    for (const id of expected) expect(result.results[id]).toEqual(nothing);
    // Every other save the ready request had is still built.
    expect(result.built).toEqual(
      ready.built.filter(id => !(expected as readonly string[]).includes(id)),
    );
  },
);

// A spoken request differs only in how the user's words arrived.
test('a spoken request is offered the saves the same typed request is', async () => {
  const differences: unknown[] = [];
  let compared = 0;
  for (const typed of additionalSaveInputs()) {
    const { observer } = typed;
    if (
      observer.inputOrigin !== 'composer' ||
      observer.photoInput ||
      !observer.templateProposalOwner
    )
      continue;
    // A turn whose voice selection is missing its model is not a voice turn.
    if (observer.expectedVoiceSelection) continue;
    const { selected } = await prepareTextOffer(typed);
    const spoken = {
      ...typed,
      observer: {
        ...observer,
        inputOrigin: 'shortcut' as const,
        spokenRequest: true as const,
        expectedVoiceSelection: selected,
      },
    };
    const offers = await Promise.all(
      [typed, spoken].map(
        async input => (await prepareTextOffer(input)).actions,
      ),
    );
    compared++;
    if (offers[0]!.sort().join() !== offers[1]!.sort().join())
      differences.push(offers);
  }
  expect(compared).toBeGreaterThan(100);
  expect(differences).toEqual([]);
});

// No combination of request content changes the list. A save is either bound
// to its target or answers its declared result, never both or neither.
test.each([
  ['save combinations', saveCombinations, 8192],
  ['further inputs and pairs', additionalSaveInputs, 266],
] as const)('%s keep the complete list', async (_, cases, count) => {
  const everBuilt = new Set<string>();
  const differences: number[] = [];
  let index = 0;
  let rejected = 0;
  for (const request of cases()) {
    index++;
    // Photo ownership is checked before a request can be prepared.
    if (request.observer.photoInput && !request.observer.retentionSession) {
      await expect(prepareTextOffer(request)).rejects.toThrow(
        'Conversation photo is unavailable.',
      );
      rejected++;
      continue;
    }
    const {
      ids: prepared,
      nativeIds,
      actions,
      results,
    } = await prepareTextOffer(request);
    actions.forEach(id => everBuilt.add(id));
    const answering = [...actionIds].filter(id => results[id]);
    if (
      nativeIds.join() !== prepared.join() ||
      prepared.sort().join() !==
        (request.withoutToolCalling ? '' : listed(request.search)) ||
      (!request.withoutToolCalling &&
        [...actions, ...answering].sort().join() !==
          [...actionIds].sort().join())
    ) {
      differences.push(index);
    }
  }
  expect(index).toBe(count);
  expect(rejected).toBe(cases === saveCombinations ? 0 : 1);
  expect(differences).toEqual([]);
  if (cases === saveCombinations) {
    expect([...everBuilt].sort()).toEqual(
      [...actionIds]
        .filter(id => id !== ids.dailyReport && id !== ids.possibilities)
        .sort(),
    );
  } else {
    expect([...everBuilt].sort()).toEqual([...actionIds].sort());
  }
});
