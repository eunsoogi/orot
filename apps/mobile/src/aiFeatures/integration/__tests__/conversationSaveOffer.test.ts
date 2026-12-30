import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  saveInput,
  owner,
  saveCombinations,
  additionalSaveInputs,
} from '../testSupport/conversationSaveCombinations';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';

const declared = Object.values(conversationToolDeclarations);
/** A written answer carries what the tool of a speaking model does. */
const written = declared.filter(
  ({ requires }) =>
    !(requires as readonly string[]).includes('speech-only-model'),
);
const actionIds = new Set<string>(
  written.filter(tool => tool.kind === 'action').map(tool => tool.id),
);
const listed = (search?: boolean) =>
  written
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
  expect(ready.built).toEqual([ids.visitQuestions]);
});

test.each([
  ['without a retained session', { retentionSession: undefined }, {}],
  [
    'with a stale model owner',
    { templateProposalOwner: { ...owner, current: () => false } },
    {},
  ],
  ['without a visit link admission', {}, { admission: false }],
] as const)(
  'a save with no target %s stays listed and answers its declared result',
  async (_case, observer, options) => {
    const ready = await saves({});
    const result = await saves(observer as never, options);
    expect(result.list).toBe(ready.list);
    expect(result.results[ids.visitQuestions]).toEqual(nothing);
    expect(result.built).toEqual([]);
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
  ['save combinations', saveCombinations, 1024],
  ['further inputs and pairs', additionalSaveInputs, 198],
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
