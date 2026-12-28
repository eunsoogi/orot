import { LOCAL_MEMORY_MAX_RESULTS } from '@orot/agent-runtime';
import type { AgentMemoryHit, AgentMemoryService } from '@orot/agent-memory';
import {
  providerVisibleAgentMemory,
  providerVisibleMemoryReader,
} from '../providerVisibleMemory';

const open = (id: string): AgentMemoryHit => ({
  id,
  memoryKey: 'visible:' + id,
  text: 'Synthetic eligible text',
  kind: 'reviewed_interaction',
  score: 0.8,
  provenance: {
    sourceIds: ['synthetic-reviewed'],
    reviewState: 'human_reviewed',
  },
  createdAt: 1,
});

/** One sentence as the person's note, and as the memory of the turn it was
 * said in. The note is the row a lookup returns. */
const sentence = 'Synthetic sentence that is stored twice.';
const note = {
  ...open('note'),
  memoryKey: 'manual-history-memory:conversation-local-memory:auto:synthetic',
  text: `Date line\nTitle\n${sentence}`,
};
const statement = {
  ...open('statement'),
  memoryKey: 'conversation-statement:synthetic',
  text: `Date line\n${sentence}`,
};
const malformed = {
  ...open('malformed'),
  memoryKey: 7,
} as unknown as AgentMemoryHit;

/** Only recall is under test; all other wrapper methods stay uncalled. */
function fixtures(order: readonly AgentMemoryHit[]) {
  const recall = jest.fn(
    async (
      _query: string,
      _opts?: { limit?: number; tags?: string[]; minSimilarity?: number },
    ) => [...order],
  );
  const query = providerVisibleMemoryReader({ recall });
  const graph = providerVisibleAgentMemory({
    recall,
  } as unknown as AgentMemoryService);
  return { recall, query, graph };
}

test('each adapter ranks once, returns one sentence once as the note, and keeps ordering and limit', async () => {
  const x = open('x');
  const y = open('y');
  const z = open('z');
  const { recall, graph, query } = fixtures([
    malformed,
    x,
    statement,
    note,
    y,
    z,
  ]);
  const selected = {
    limit: 3,
    tags: ['reviewed_interaction'],
    minSimilarity: 0.7,
  };
  expect(await graph.recall('query', selected)).toEqual([x, note, y]);
  expect(recall).toHaveBeenCalledTimes(1);
  expect(recall).toHaveBeenCalledWith('query', {
    ...selected,
    limit: 3 + LOCAL_MEMORY_MAX_RESULTS,
  });
  expect(selected.limit).toBe(3);
  recall.mockClear();
  expect(await query.recall('query', { limit: 2 })).toEqual([x, note]);
  expect(recall).toHaveBeenCalledTimes(1);
  expect(recall).toHaveBeenCalledWith('query', {
    limit: 2 + LOCAL_MEMORY_MAX_RESULTS,
  });
});

test.each([4, 5])(
  'uses the same pinned search window and final cap for local page %s',
  async limit => {
    const visible = Array.from({ length: 8 }, (_, index) =>
      open(`eligible-${index}`),
    );
    const late = {
      ...open('too-late'),
      get provenance(): AgentMemoryHit['provenance'] {
        throw new Error('The wrapper must not inspect the ninth candidate.');
      },
    };
    const { recall, graph, query } = fixtures([
      malformed,
      ...visible.slice(0, 2),
      malformed,
      ...visible.slice(2, 6),
      late,
      ...visible.slice(6),
    ]);
    for (const port of [query, graph]) {
      recall.mockClear();
      expect(await port.recall('query', { limit })).toEqual(
        visible.slice(0, limit),
      );
      expect(recall.mock.calls).toEqual([['query', { limit: 8 }]]);
    }
  },
);

test('many malformed hits are not exposed, expanded across pages or filtered beyond the fixed local window', async () => {
  const late = {
    ...open('too-late'),
    get provenance(): AgentMemoryHit['provenance'] {
      throw new Error('The bounded wrapper must not inspect a late candidate.');
    },
  };
  const { recall, graph } = fixtures([
    ...Array<AgentMemoryHit>(1 + LOCAL_MEMORY_MAX_RESULTS).fill(malformed),
    late,
    ...Array<AgentMemoryHit>(200).fill(malformed),
  ]);
  expect(await graph.recall('query', { limit: 1 })).toEqual([]);
  expect(recall).toHaveBeenCalledTimes(1);
  expect(recall).toHaveBeenCalledWith('query', {
    limit: 1 + LOCAL_MEMORY_MAX_RESULTS,
  });
});

test.each([undefined, 0, -3, Number.NaN, Number.MAX_SAFE_INTEGER])(
  'does not expand a missing, invalid or large legacy limit: %s',
  async limit => {
    const eligible = open('eligible');
    const { recall, graph, query } = fixtures([malformed, malformed, eligible]);
    const original = limit === undefined ? undefined : { limit };
    for (const port of [query, graph]) {
      recall.mockClear();
      expect(await port.recall('query', original)).toEqual([eligible]);
      expect(recall).toHaveBeenCalledTimes(1);
      expect(recall.mock.calls[0]?.[1]).toBe(original);
    }
  },
);
