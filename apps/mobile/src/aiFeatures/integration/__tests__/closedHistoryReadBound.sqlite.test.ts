import '../testSupport/remoteConversationKeychain';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import { recording } from '../../../storage/testSupport/schemaReuseTrace';
import { turnText } from '../../../storage/testSupport/closedAnswers';
import { editRecord } from '../../../storage/testSupport/closingReasonsThroughReports';
import { readClosedToModelUse } from '../../../storage/closedToModelUse';

const models = [
  'apple',
  'claude',
] as const satisfies readonly SelectableModel[];
const shapes = ['dense', 'last-four'] as const;
const sizes = [8, 32] as const;
const date = (index: number) =>
  new Date(
    Date.parse('2026-10-05T00:00:00.000Z') + index * 60_000,
  ).toISOString();

async function countSend(
  model: (typeof models)[number],
  shape: (typeof shapes)[number],
  size: number,
) {
  const f = await setup();
  try {
    const parents = Array.from({ length: size }, (_, index) => ({
      id: `turn-${index + 1}`,
      createdAt: date(index + 1),
    }));
    for (const [index, turn] of parents.entries())
      await f.save(turn.id, {
        ...turnText(turn.id),
        createdAt: turn.createdAt,
        ...(index
          ? {
              historicalDialogueParents: parents.slice(
                shape === 'dense' ? 0 : Math.max(0, index - 4),
                index,
              ),
            }
          : {}),
        ...(index === 0
          ? { sources: [f.personal], citations: [f.personal.reference] }
          : {}),
      });
    const ids = parents.map(({ id }) => id);
    const probe = recording({ ...f.db });
    Object.assign(f.db, probe.facade);
    let first: number | undefined;
    const { bodies, restore } = await selectSyntheticModel(model, () => {
      if (first === undefined)
        first = probe
          .take()
          .statements.filter(query =>
            /^\s*(SELECT|PRAGMA|EXPLAIN)\b/i.test(query),
          ).length;
      return conversationAnswer;
    });
    const closeNow = () => editRecord(f);
    const service = conversationServices({ ...f, closeNow });
    async function send(closed: boolean) {
      first = undefined;
      probe.take();
      const from = bodies.length;
      const outcome = await service.sendRagMessage(
        '이어서 알려 주세요.',
        [],
        new AbortController().signal,
        {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: { id: 'selected', version: 0 },
        },
      );
      expect(outcome.status).toBe('answer');
      expect(first).toBeDefined();
      const sent = bodies.slice(from).join('\n');
      expect(turnsIn(sent, ids)).toEqual(
        closed ? [] : expect.arrayContaining([ids.at(-1)!]),
      );
      return first!;
    }
    try {
      expect(await readClosedToModelUse(f.db, ids)).toEqual(new Set());
      await send(false);
      const open = await send(false);
      await closeNow();
      expect(await readClosedToModelUse(f.db, ids)).toEqual(new Set(ids));
      await send(true);
      const edited = await send(true);
      return { open, edited };
    } finally {
      restore();
      jest.restoreAllMocks();
    }
  } finally {
    f.close();
  }
}

test.each(
  models.flatMap(model => shapes.map(shape => [model, shape] as const)),
)(
  '%s sends current history with bounded storage reads (%s)',
  async (model, shape) => {
    const small = await countSend(model, shape, sizes[0]);
    const large = await countSend(model, shape, sizes[1]);
    // The stock warm Send used 26 reads when open and 24/28 after edit.
    // The larger host baseline observed at most 31 physical statements before
    // the first callback. Neither bound may grow with the number of turns.
    for (const state of ['open', 'edited'] as const) {
      expect(small[state]).toBeGreaterThan(0);
      expect(large[state]).toBeGreaterThan(0);
      expect(small[state]).toBeLessThanOrEqual(31);
      expect(large[state]).toBeLessThanOrEqual(small[state]);
    }
  },
);
