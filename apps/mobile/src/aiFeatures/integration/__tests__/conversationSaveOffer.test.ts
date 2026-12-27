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
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';

const declared = Object.values(conversationToolDeclarations);
const actionIds = new Set<string>(
  declared.filter(tool => tool.kind === 'action').map(tool => tool.id),
);
const allIds = declared
  .map(tool => tool.id)
  .sort()
  .join();

async function saves(...args: Parameters<typeof saveInput>) {
  const { actions, offer } = await prepareTextOffer(saveInput(...args));
  return {
    built: actions.sort(),
    offered: offer.offered.filter(id => actionIds.has(id)).sort(),
    reasons: Object.fromEntries(offer.excluded.map(item => [item.id, item])),
  };
}

test('the ready request is offered and built every save it can bind', async () => {
  const ready = await saves({});
  expect(ready.built).toEqual(ready.offered);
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
    {
      [ids.statedMemory]: 'health-history-to-save',
      [ids.currentStatement]: 'statement-to-remember',
    },
  ],
  [
    'without a save confirmation',
    { confirmHistorySave: undefined },
    {},
    { [ids.currentStatement]: 'statement-to-remember' },
  ],
  [
    'with a stale model owner',
    { templateProposalOwner: { ...owner, current: () => false } },
    {},
    {
      [ids.ordinaryMemory]: 'ordinary-memory-to-propose',
      [ids.currentStatement]: 'statement-to-remember',
      [ids.visitQuestions]: 'visit-questions-to-bookmark',
    },
  ],
  [
    'with a statement cue',
    {},
    { question: cue },
    {
      [ids.ordinaryMemory]: 'open-ended-request',
      [ids.statedMemory]: 'open-ended-request',
      [ids.visitQuestions]: 'open-ended-request',
    },
  ],
  [
    'without a visit link admission',
    {},
    { admission: false },
    { [ids.visitQuestions]: 'visit-questions-to-bookmark' },
  ],
  [
    'when the ordinary memory cannot bind',
    { ordinaryMemorySidecarReady: () => false },
    {},
    { [ids.ordinaryMemory]: 'ordinary-memory-to-propose' },
  ],
] as const)(
  'a save left out %s is left out by the builder with its reason',
  async (_case, observer, options, expected) => {
    const ready = await saves({});
    const result = await saves(observer as never, options);
    expect(result.built).toEqual(result.offered);
    for (const [id, precondition] of Object.entries(expected)) {
      expect(result.built).not.toContain(id);
      expect(result.reasons[id]).toEqual({
        id,
        precondition,
        reason: conversationToolPreconditions[precondition],
      });
    }
    // Every other save the ready request had is still built.
    expect(result.built).toEqual(ready.built.filter(id => !(id in expected)));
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

// The builder must describe the final, bound request in both directions.
// Also prove that a missing tool has exactly one declared reason.
test.each([
  ['save combinations', saveCombinations, 8192],
  ['further inputs and pairs', additionalSaveInputs, 266],
] as const)('%s match the complete prepared list', async (_, cases, count) => {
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
      offer,
    } = await prepareTextOffer(request);
    actions.forEach(id => everBuilt.add(id));
    const omitted = offer.excluded.map(item => item.id);
    const savesOffered = offer.offered.filter(id => actionIds.has(id));
    if (
      nativeIds.join() !==
        (request.withoutToolCalling ? '' : prepared.join()) ||
      actions.sort().join() !== savesOffered.sort().join() ||
      prepared.sort().join() !== [...offer.offered].sort().join() ||
      [...prepared, ...omitted].sort().join() !== allIds ||
      offer.excluded.some(
        item =>
          !declared
            .find(tool => tool.id === item.id)
            ?.requires.includes(item.precondition) ||
          item.reason !== conversationToolPreconditions[item.precondition],
      )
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
