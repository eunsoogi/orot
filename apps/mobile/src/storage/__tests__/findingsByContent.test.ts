import {
  comparableContent,
  findingsByContent,
} from '../testSupport/findingsByContent';

const { Buffer } = require('node:buffer') as {
  Buffer: { from(text: string): { toString(encoding: 'hex'): string } };
};
declare const process: { env: Record<string, string | undefined> };

const checkpointId = (index: number) =>
  `1f200907-0684-6940-800${index}-1ac3273fb6e2`;
const hex = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('hex').toUpperCase();

/** A paused answer as one run of the flow saves it. */
const savedRows = (first = 1, second = 2, at = '2026-12-26T01:02:03.004Z') => ({
  conversation_requests: [{ id: 'request', status: 'interrupted' }],
  conversation_steering_receipt_times: [{ id: 'typed', submitted_at: at }],
  conversation_workflow_resumes: [
    {
      checkpoint_id: checkpointId(second),
      boundary: JSON.stringify({ checkpointId: checkpointId(second) }),
    },
  ],
  langgraph_checkpoint_writes: [
    {
      checkpoint_id: checkpointId(second),
      task_id: `279da10b-d56a-5161-995c-4f32349e036${first}`,
    },
  ],
  langgraph_checkpoints: [
    {
      checkpoint_id: checkpointId(first),
      parent_checkpoint_id: null as string | null,
      checkpoint: hex({ id: checkpointId(first), ts: at }),
    },
    {
      checkpoint_id: checkpointId(second),
      parent_checkpoint_id: checkpointId(first),
      checkpoint: hex({ id: checkpointId(second), ts: at }),
    },
  ],
});
type Saved = ReturnType<typeof savedRows>;
const schema = 'CREATE TRIGGER erase';
const saved = (...run: Parameters<typeof savedRows>) => ({
  rows: savedRows(...run),
  withText: ['conversation_requests'],
  schema,
});
const changed = (change: (rows: Saved) => void) => {
  const rows = savedRows();
  change(rows);
  return { ...saved(), rows };
};

test('two runs of a flow are equal, although the clock moved on', () => {
  expect(comparableContent(saved(3, 7, '2026-12-26T09:08:07.006Z'))).toBe(
    comparableContent(saved()),
  );
});

test('two checkpoints can be saved in one millisecond or not', () => {
  const later = changed(rows => {
    rows.langgraph_checkpoints[1]!.checkpoint = hex({
      id: checkpointId(2),
      ts: '2026-12-26T01:02:03.005Z',
    });
  });
  expect(comparableContent(later)).toBe(comparableContent(saved()));
});

test.each<[string, (rows: Saved) => void]>([
  ['a status', rows => (rows.conversation_requests[0]!.status = 'active')],
  ['a missing row', rows => rows.langgraph_checkpoints.pop()],
  [
    'a resume of an earlier checkpoint',
    rows =>
      (rows.conversation_workflow_resumes[0]!.checkpoint_id = checkpointId(1)),
  ],
  [
    'a boundary of an unknown checkpoint',
    rows =>
      (rows.conversation_workflow_resumes[0]!.boundary = JSON.stringify({
        checkpointId: checkpointId(9),
      })),
  ],
  [
    'an order of the checkpoints',
    rows => {
      const [first, second] = rows.langgraph_checkpoints;
      first!.checkpoint_id = checkpointId(2);
      second!.checkpoint_id = checkpointId(1);
    },
  ],
  [
    'text in place of a time',
    rows =>
      (rows.conversation_steering_receipt_times[0]!.submitted_at = 'Synthetic'),
  ],
  [
    'text inside a checkpoint',
    rows =>
      (rows.langgraph_checkpoints[0]!.checkpoint = hex({
        id: checkpointId(1),
        ts: '2026-12-26T01:02:03.004Z',
        text: 'Synthetic',
      })),
  ],
  [
    'an ID in another column',
    rows => (rows.conversation_requests[0]!.id = checkpointId(8)),
  ],
])('%s makes the content different', (_name, change) => {
  expect(comparableContent(changed(change))).not.toBe(
    comparableContent(saved()),
  );
});

test('bytes are not the text that they spell', () => {
  const stored = (value: unknown) =>
    comparableContent({ rows: { entries: [{ value }] }, schema });
  const bytes = stored(new Uint8Array([65, 66, 67]));
  for (const text of ['ABC', 'bytes:ABC', '{"bytes":"ABC"}'])
    expect(stored(text)).not.toBe(bytes);
});

test('another trigger makes the content different', () => {
  expect(
    comparableContent({ rows: savedRows(), schema: `${schema} AFTER UPDATE` }),
  ).not.toBe(comparableContent(saved()));
});

test('a file whose schema was not read cannot be compared', () => {
  expect(() => comparableContent({ rows: savedRows() })).toThrow(
    'The schema was not read.',
  );
});

describe('a check of equal files', () => {
  const flag = 'OROT_CHECK_EQUAL_FILES';
  const before = process.env[flag];
  afterEach(() => {
    if (before === undefined) delete process.env[flag];
    else process.env[flag] = before;
  });

  test('runs once for each content and each kind of check', async () => {
    delete process.env[flag];
    const once = findingsByContent();
    const look = jest.fn(async () => ['table']);
    expect(await once('new start', saved(), look)).toEqual(['table']);
    expect(await once('new start', saved(3, 7), look)).toEqual(['table']);
    expect(look).toHaveBeenCalledTimes(1);
    await once('completed', saved(), look);
    await once(
      'new start',
      changed(rows => rows.langgraph_checkpoints.pop()),
      look,
    );
    expect(look).toHaveBeenCalledTimes(3);
  });

  test('can run every time, and then fails on another finding', async () => {
    process.env[flag] = '1';
    const once = findingsByContent();
    await once('new start', saved(), async () => []);
    await once('new start', saved(3, 7), async () => []);
    await expect(
      once('new start', saved(), async () => ['table']),
    ).rejects.toThrow('Equal files differ');
  });
});
