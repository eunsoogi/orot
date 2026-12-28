import type { ImageInputRequest } from '@orot/model-runtime';

import { withPhotoToolTurns } from '../testSupport/mediaToolPorts';
import { createConversationPhotoImageSend } from '../sendConversationPhotoImage';
import {
  earlierRecordId,
  mediaToolTurnFixture,
  scriptedMediaTurn,
} from '../testSupport/mediaToolTurnFixture';
import { setupPhotoSend } from '../testSupport/directPhotoSendFixture';

afterEach(() => jest.restoreAllMocks());

const readEarlier = {
  id: 'call-read',
  name: 'local-personal-records',
  arguments: { query: 'synthetic note' },
};

/** The typed turn's tools, built for the selection the composer reviewed. */
function toolsOf(f: ReturnType<typeof mediaToolTurnFixture>) {
  return jest.fn((signal: AbortSignal, toolTurns: boolean) =>
    f.tools({ selected: f.selected, signal, toolTurns }),
  );
}

describe('photo turn', () => {
  test('sends the photos once with the typed turn tools and cites the earlier record', async () => {
    const f = mediaToolTurnFixture();
    const photo = setupPhotoSend();
    const turn = scriptedMediaTurn([readEarlier]);
    withPhotoToolTurns(turn);
    const tools = toolsOf(f);
    const send = createConversationPhotoImageSend({
      ...photo.input,
      prompt: 'Compare this lab result with my last one.',
      tools,
    });
    const outcome = await send();
    expect(outcome).toMatchObject({
      status: 'answer',
      text: 'Synthetic comparison with the earlier record.',
    });
    expect(tools).toHaveBeenCalledWith(expect.anything(), true);
    // The photos travel only in the single start; the plain wire is unused.
    expect(turn.start).toHaveBeenCalledTimes(1);
    expect(turn.start.mock.calls[0]![0]).toMatchObject({
      text: 'Compare this lab result with my last one.',
      jpegBase64s: [expect.any(String)],
    });
    expect(photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(JSON.stringify(turn.continuations)).not.toContain(
      (turn.start.mock.calls[0]![0] as unknown as { jpegBase64s: string[] })
        .jpegBase64s[0],
    );
    if (outcome.status !== 'answer') throw new Error('Expected an answer.');
    expect(
      JSON.stringify(f.source.registry.resolve(outcome.citations![0]!)),
    ).toContain(earlierRecordId);
  });

  test('a photo port without tool turns sends the same request as before', async () => {
    const f = mediaToolTurnFixture();
    const photo = setupPhotoSend();
    const tools = toolsOf(f);
    const send = createConversationPhotoImageSend({ ...photo.input, tools });
    await expect(send()).resolves.toEqual({
      status: 'answer',
      text: '합성 사진 설명',
    });
    expect(tools).toHaveBeenCalledWith(expect.anything(), false);
    expect(f.loadLocalData).not.toHaveBeenCalled();
    expect(photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(photo.startPhotoResponse.mock.calls[0]![2]).toEqual({
      model: 'synthetic-declared-model',
      directPhoto: { jpegBase64: expect.any(String), text: '' },
    });
  });

  test('revoking the grant during a tool call saves no answer', async () => {
    const f = mediaToolTurnFixture();
    const photo = setupPhotoSend();
    const turn = scriptedMediaTurn([readEarlier], undefined, () =>
      photo.retire(),
    );
    withPhotoToolTurns(turn);
    const send = createConversationPhotoImageSend({
      ...photo.input,
      tools: toolsOf(f),
    });
    await expect(send()).resolves.toEqual({ status: 'cancelled' });
    expect(turn.continuations).toEqual([]);
  });
});

test('an admitted photo tool start with a typed size refusal cannot fall back or send the original again', async () => {
  const f = mediaToolTurnFixture();
  const photo = setupPhotoSend();
  const turn = scriptedMediaTurn([readEarlier]);
  const start = jest.fn(async (request: Parameters<typeof turn.start>[0]) => {
    // The existing common tool offer loads the local source once before dispatch.
    // No tool handler has read records or requested downstream consent yet.
    expect(f.loadLocalData).toHaveBeenCalledTimes(1);
    expect(f.source.data.readCandidates).not.toHaveBeenCalled();
    expect(f.source.data.loadCurrentChunks).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
    (request as ImageInputRequest & typeof request).onFailure?.({
      code: 'context_limit',
      message: 'Synthetic private detail',
      retryable: false,
      answered: true,
    });
    return null;
  });
  withPhotoToolTurns({ ...turn, start });
  const send = createConversationPhotoImageSend({
    ...photo.input,
    tools: toolsOf(f),
  });
  await expect(send()).resolves.toEqual({ status: 'context_limit' });
  expect(start).toHaveBeenCalledTimes(1);
  expect(turn.continuations).toEqual([]);
  expect(photo.startPhotoResponse).not.toHaveBeenCalled();
  expect(photo.ordinaryStart).not.toHaveBeenCalled();
  expect(f.loadLocalData).toHaveBeenCalledTimes(1);
  expect(f.source.data.readCandidates).not.toHaveBeenCalled();
  expect(f.source.data.loadCurrentChunks).not.toHaveBeenCalled();
  expect(f.authorize).not.toHaveBeenCalled();
});
