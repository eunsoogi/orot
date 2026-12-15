import { conversationMutationExecution } from '../conversationMutationExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import {
  composer,
  onDevice,
  prior,
  remote,
  textData,
  textRequests,
  yes,
} from '../testSupport/conversationToolOfferRequests';
import {
  conversationToolDeclarations,
  conversationToolIds as ids,
} from '../../../conversationTools/conversationToolDeclarations';
import { conversationToolPreconditions } from '../../../conversationTools/conversationToolPreconditions';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';

/**
 * A save is offered or left out only by the shared builder (#3938). Each case
 * changes one thing a save needs before the model runs, starting from Visit
 * Questions on screen: the request, its save confirmation, the model owner,
 * the statement cue, the visit link admission, the ordinary memory binding.
 * The saves built for the model must equal the saves the builder offered,
 * and every save left out must carry the builder's declared reason.
 */
const visit = textRequests['composer visit questions on screen'].observer;
const owner = visit.templateProposalOwner!;
const cue = textRequests['composer current statement cue'].question!;
const actionIds = new Set<string>(
  Object.values(conversationToolDeclarations)
    .filter(tool => tool.kind === 'action')
    .map(tool => tool.id),
);

function saves(
  observer: Partial<RagConversationObserver>,
  options: {
    question?: string;
    admission?: boolean;
    remote?: boolean;
    prior?: boolean;
  } = {},
) {
  const data = textData();
  const registry = new LocalEvidenceReferenceRegistry();
  const { consent } = publicEvidenceFixture();
  const selected = (options.remote ? remote() : onDevice) as never;
  const mutation = conversationMutationExecution({
    baseExecution: executionOptions({
      selected,
      operationRunId: 'synthetic-run',
      registry,
      consent,
      consentPurpose: 'record_conversation',
      tools: [],
    }),
    photo: undefined,
    photoEvidence: undefined,
    selected,
    data,
    registry,
    observer: composer({ ...visit, ...observer }),
    question: options.question ?? '오늘 걸음 수 알려 줘.',
    history: {
      priorTurns: [],
      references: [],
      historicalDialogueParents: observer.retainedHistory
        ? [{ id: 'answer' }]
        : [],
      protectedAuthoredSources: options.prior
        ? [{ id: 'prior', createdAt: '2026-01-01T00:00:00Z', question: prior }]
        : [],
    } as never,
    remoteMemory: true,
    ...(options.admission === false
      ? {}
      : {
          visitQuestionsLinkAdmission: {
            scope: 'visit-questions-link',
            isCurrent: yes,
          } as never,
        }),
  });
  const execution = mutation.execution as { actions?: { id: string }[] };
  const built = (execution.actions ?? []).map(action => action.id).sort();
  const offered = mutation.toolOffer.offered
    .filter(id => actionIds.has(id))
    .sort();
  const reasons = Object.fromEntries(
    mutation.toolOffer.excluded.map(item => [item.id, item]),
  );
  mutation.disposeAnswerMemory();
  return { built, offered, reasons };
}

const ready = saves({});

test('the ready request is offered and built every save it can bind', () => {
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
  (_case, observer, options, expected) => {
    const result = saves(observer as never, options);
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

/** One thing each save may need before the model runs, toggled one bit each. */
const variations: readonly [
  Partial<RagConversationObserver>,
  Parameters<typeof saves>[1],
][] = [
  [{ retentionSession: undefined }, {}],
  [{ retentionRequestId: undefined }, {}],
  [{ confirmHistorySave: undefined }, {}],
  [{ templateProposalOwner: { ...owner, current: () => false } }, {}],
  [{ expectedVoiceSelection: {} } as never, {}],
  [{ protectedLocalInput: true }, {}],
  [{ inputOrigin: 'shortcut' }, {}],
  [{ ordinaryMemorySidecarReady: () => false }, {}],
  [
    {
      retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
      reportBookmark: { lease: { id: 'session', version: 0 }, current: yes },
    } as never,
    {},
  ],
  [{}, { question: cue }],
  [{}, { admission: false }],
  [{}, { remote: true }],
  [{}, { prior: true }],
];

test('no save is left out or added outside the builder in any combination', () => {
  const mismatches: string[] = [];
  const everBuilt = new Set<string>();
  for (let mask = 0; mask < 2 ** variations.length; mask++) {
    const chosen = variations.filter(
      (_, bit) => Math.floor(mask / 2 ** bit) % 2 === 1,
    );
    const observer = Object.assign({}, ...chosen.map(([o]) => o));
    const options = Object.assign({}, ...chosen.map(([, o]) => o));
    const result = saves(observer, options);
    result.built.forEach(id => everBuilt.add(id));
    if (result.built.join() !== result.offered.join())
      mismatches.push(`${mask}: ${result.built} != ${result.offered}`);
  }
  expect(mismatches).toEqual([]);
  // The combinations reach every save a composer request can bind.
  expect([...everBuilt].sort()).toEqual(
    [...actionIds]
      .filter(id => id !== ids.dailyReport && id !== ids.possibilities)
      .sort(),
  );
});
