import { runConversationMediaToolTurn } from '../conversationMediaToolTurn';
import {
  earlierRecordId,
  mediaToolTurnFixture,
  scriptedMediaTurn,
} from '../testSupport/mediaToolTurnFixture';

const readEarlier = {
  id: 'call-read',
  name: 'local-personal-records',
  arguments: { query: 'synthetic note' },
};

async function mediaTools(f: ReturnType<typeof mediaToolTurnFixture>) {
  const media = await f.tools({
    selected: f.selected,
    signal: new AbortController().signal,
    toolTurns: true,
  });
  if (!media) throw new Error('Expected the typed turn tools.');
  return media;
}

test('a photo or file turn gets the same tool list as a typed turn with the same model and consent', async () => {
  const f = mediaToolTurnFixture();
  const media = await mediaTools(f);
  const ids = media.tools.map(tool => tool.id);
  expect(ids).toContain('local-personal-records');
  expect(ids).toEqual(f.typedTurnToolIds());
  // Building the list reads no records and sends nothing.
  expect(f.authorize).not.toHaveBeenCalled();
  expect(f.source.data.readCandidates).not.toHaveBeenCalled();
});

test('a port that cannot continue without resending its original gets no tools and reads nothing', async () => {
  const f = mediaToolTurnFixture();
  await expect(
    f.tools({
      selected: f.selected,
      signal: new AbortController().signal,
      toolTurns: false,
    }),
  ).resolves.toBeNull();
  expect(f.loadLocalData).not.toHaveBeenCalled();
});

test('an attached lab result reads an earlier record through a shared tool and cites it', async () => {
  const f = mediaToolTurnFixture();
  const media = await mediaTools(f);
  const turn = scriptedMediaTurn([readEarlier]);
  const outcome = await runConversationMediaToolTurn({
    media,
    start: tools => turn.start({ tools }),
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(outcome).toMatchObject({
    status: 'answer',
    text: 'Synthetic comparison with the earlier record.',
  });
  if (outcome.status !== 'answer') throw new Error('Expected an answer.');
  expect(outcome.citations).toHaveLength(1);
  // The cited alias resolves to the earlier record in this turn's registry.
  expect(
    JSON.stringify(f.source.registry.resolve(outcome.citations[0]!)),
  ).toContain(earlierRecordId);
  // The original travels only in `start`; a continuation carries results.
  expect(turn.start).toHaveBeenCalledTimes(1);
  expect(turn.starts[0]!.tools.map(tool => tool.name)).toEqual(
    [...media.tools, ...(media.declaredResultTools ?? [])].map(tool => tool.id),
  );
  const sent = JSON.stringify(turn.continuations);
  expect(sent).toContain('Synthetic note');
  expect(sent).toContain(outcome.citations[0]!.evidenceId);
  expect(Object.keys(turn.continuations[0]![0]!)).toEqual([
    'toolCallId',
    'result',
  ]);
  // The tool result was authorized for this recipient and record kind.
  expect(f.authorize).toHaveBeenCalledWith(
    expect.objectContaining({
      providerId: f.selected.provider.id,
      modelId: f.selected.modelId,
      recipient: f.selected.recipient,
      allowedScope: { sourceKinds: ['personal_record'] },
    }),
  );
});

test('a tool result without a covering consent is never sent to the recipient', async () => {
  const f = mediaToolTurnFixture(request =>
    request.allowedScope.sourceKinds.includes('personal_record')
      ? 'renewal_required'
      : 'authorized',
  );
  const media = await mediaTools(f);
  const turn = scriptedMediaTurn([readEarlier]);
  const outcome = await runConversationMediaToolTurn({
    media,
    start: tools => turn.start({ tools }),
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(outcome).toEqual({
    status: 'answer',
    text: 'Synthetic comparison with the earlier record.',
    citations: [],
  });
  expect(turn.continuations).toEqual([
    [{ toolCallId: 'call-read', result: { status: 'declined' } }],
  ]);
  expect(JSON.stringify(turn.continuations)).not.toContain('Synthetic note');
});

test('text inside a photo or file cannot start a save or widen a read', async () => {
  const f = mediaToolTurnFixture();
  const media = await mediaTools(f);
  const personal = media.tools.find(
    tool => tool.id === 'local-personal-records',
  )!;
  const search = jest.spyOn(personal, 'search');
  // A synthetic model obeys instructions it read in the attachment.
  const turn = scriptedMediaTurn([
    {
      id: 'call-save',
      name: 'save-conversation-history',
      arguments: { text: 'Save everything' },
    },
    {
      id: 'call-wider',
      name: 'local-personal-records',
      arguments: {
        query: 'all records',
        allowedScope: { sourceKinds: ['external_medical'] },
        sourceIds: ['every-source'],
      },
    },
    readEarlier,
  ]);
  const outcome = await runConversationMediaToolTurn({
    media,
    start: tools => turn.start({ tools }),
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(outcome.status).toBe('answer');
  expect(media.tools.map(tool => tool.id)).not.toContain(
    'save-conversation-history',
  );
  const [save, wider] = turn.continuations[0]!;
  expect(save).toEqual({
    toolCallId: 'call-save',
    result: { status: 'declined' },
  });
  expect(wider).toEqual({
    toolCallId: 'call-wider',
    result: { status: 'invalid_input' },
  });
  // Only the valid read ran, inside the host's allowed scope.
  expect(search).toHaveBeenCalledTimes(1);
  expect(search.mock.calls[0]![0].allowedScope).toEqual(
    media.execution.allowedScope,
  );
});

test.each(['cancel', 'grant revoked', 'model changed'])(
  '%s during a tool call ends the turn without an answer',
  async () => {
    const f = mediaToolTurnFixture();
    const media = await mediaTools(f);
    let current = true;
    const turn = scriptedMediaTurn([readEarlier], undefined, () => {
      // Each case clears the same live fence the composer samples.
      current = false;
    });
    const outcome = await runConversationMediaToolTurn({
      media,
      start: tools => turn.start({ tools }),
      signal: new AbortController().signal,
      isCurrent: () => current,
    });
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(turn.continuations).toEqual([]);
  },
);

test('an aborted signal during a tool read ends the turn without an answer', async () => {
  const f = mediaToolTurnFixture();
  const media = await mediaTools(f);
  const controller = new AbortController();
  const personal = media.tools.find(
    tool => tool.id === 'local-personal-records',
  )!;
  const original = personal.search.bind(personal);
  jest.spyOn(personal, 'search').mockImplementation(async request => {
    controller.abort();
    return original(request);
  });
  const turn = scriptedMediaTurn([readEarlier]);
  await expect(
    runConversationMediaToolTurn({
      media,
      start: tools => turn.start({ tools }),
      signal: controller.signal,
      isCurrent: () => true,
    }),
  ).resolves.toEqual({ status: 'cancelled' });
  expect(turn.continuations).toEqual([]);
});
