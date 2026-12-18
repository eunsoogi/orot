import type { ImageInputPort } from '@orot/model-runtime';
import * as filePorts from '../../../providers/directFilePort';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import * as photoInput from '../conversationModelPhotoInput';
import type { SelectedAiResolution } from '../provider';
import { createConversationPhotoImageSend } from '../sendConversationPhotoImage';
import { createConversationSelectedFileSend } from '../sendConversationSelectedFile';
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
  function withToolTurns(turn: ReturnType<typeof scriptedMediaTurn>) {
    const delivery = photoInput.conversationPhotoDelivery;
    jest
      .spyOn(photoInput, 'conversationPhotoDelivery')
      .mockImplementation(selected => {
        const route = delivery(selected);
        if (route.status !== 'supported') return route;
        // A synthetic photo port that can continue without the photos.
        const port: ImageInputPort = {
          ...route.port,
          toolTurns: { start: turn.start },
        };
        return { ...route, port };
      });
  }

  test('sends the photos once with the typed turn tools and cites the earlier record', async () => {
    const f = mediaToolTurnFixture();
    const photo = setupPhotoSend();
    const turn = scriptedMediaTurn([readEarlier]);
    withToolTurns(turn);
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
    withToolTurns(turn);
    const send = createConversationPhotoImageSend({
      ...photo.input,
      tools: toolsOf(f),
    });
    await expect(send()).resolves.toEqual({ status: 'cancelled' });
    expect(turn.continuations).toEqual([]);
  });
});

describe('file turn', () => {
  type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;

  function claudeSelection(): ReadySelection {
    const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
    const provider = createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'claude-sonnet-4-6',
      catalogModel: {
        id: 'claude-sonnet-4-6',
        displayName: 'Claude Sonnet',
        directPhoto: true,
      },
      modelDisplayName: 'Claude Sonnet',
      requestKey: async () => 'sk-ant-synthetic',
      transport: async () => ({
        status: 200,
        json: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Plain document reply.' }],
          stop_reason: 'end_turn',
        },
      }),
    });
    return {
      status: 'ready',
      provider,
      modelId: 'claude-sonnet-4-6',
      recipient: descriptor.recipient,
      remoteProcessing: true,
      selection: { providerId: provider.id, modelId: 'claude-sonnet-4-6' },
      option: {
        provider,
        modelId: 'claude-sonnet-4-6',
        displayName: 'Claude Sonnet',
        privacyBoundary: 'selected-context-remote',
        availability: 'available',
      },
    } as unknown as ReadySelection;
  }

  function fileSend(
    f: ReturnType<typeof mediaToolTurnFixture>,
    extra: { isCurrent?: () => boolean } = {},
  ) {
    const readVerifiedOriginal = jest.fn(async () => ({
      mediaType: 'application/pdf' as const,
      base64: 'JVBERi0xLjQK',
      byteCount: 9,
    }));
    const tools = toolsOf(f);
    const run = createConversationSelectedFileSend({
      selected: claudeSelection(),
      fileExtension: 'pdf',
      mediaType: 'application/pdf',
      byteCount: 9,
      prompt: 'Compare this lab result with my last one.',
      signal: new AbortController().signal,
      isCurrent: extra.isCurrent ?? (() => true),
      readVerifiedOriginal,
      subscribeInvalidation: () => () => {},
      confirm: async () => true,
      tools,
    });
    return { run, readVerifiedOriginal, tools };
  }

  function withToolTurns(turn: ReturnType<typeof scriptedMediaTurn>) {
    const lookup = filePorts.directFilePort;
    const ports = new WeakMap<object, filePorts.DirectFilePort>();
    jest.spyOn(filePorts, 'directFilePort').mockImplementation(provider => {
      const port = lookup(provider);
      if (!port) return port;
      // One synthetic file port per provider, which can continue without the file.
      let bound = ports.get(port);
      if (!bound) {
        bound = { ...port, toolTurns: { start: turn.start } };
        ports.set(port, bound);
      }
      return bound;
    });
  }

  test('sends the file once with the typed turn tools and cites the earlier record', async () => {
    const f = mediaToolTurnFixture();
    const turn = scriptedMediaTurn([readEarlier]);
    withToolTurns(turn);
    const { run, readVerifiedOriginal, tools } = fileSend(f);
    const outcome = await run();
    expect(outcome).toMatchObject({
      status: 'answer',
      text: 'Synthetic comparison with the earlier record.',
    });
    expect(tools).toHaveBeenCalledWith(expect.anything(), true);
    expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
    expect(turn.start).toHaveBeenCalledTimes(1);
    expect(turn.start.mock.calls[0]![0]).toMatchObject({
      document: { base64: 'JVBERi0xLjQK' },
    });
    expect(JSON.stringify(turn.continuations)).not.toContain('JVBERi0xLjQK');
    if (outcome.status !== 'answer') throw new Error('Expected an answer.');
    expect(
      JSON.stringify(f.source.registry.resolve(outcome.citations![0]!)),
    ).toContain(earlierRecordId);
  });

  test('a file port without tool turns sends the same request as before', async () => {
    const f = mediaToolTurnFixture();
    const { run, tools } = fileSend(f);
    await expect(run()).resolves.toEqual({
      status: 'answer',
      text: 'Plain document reply.',
    });
    expect(tools).toHaveBeenCalledWith(expect.anything(), false);
    expect(f.loadLocalData).not.toHaveBeenCalled();
  });

  test('changing the model during a tool call saves no answer', async () => {
    const f = mediaToolTurnFixture();
    let current = true;
    const turn = scriptedMediaTurn([readEarlier], undefined, () => {
      current = false;
    });
    withToolTurns(turn);
    const { run } = fileSend(f, { isCurrent: () => current });
    await expect(run()).resolves.toEqual({ status: 'cancelled' });
    expect(turn.continuations).toEqual([]);
  });
});
