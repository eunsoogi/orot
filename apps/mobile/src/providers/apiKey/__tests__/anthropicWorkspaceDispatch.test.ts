import type {
  LanguageModelRequest,
  LanguageModelStreamEvent,
  ProviderResult,
} from '@orot/model-runtime';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyOption } from '../apiKeySelectionOptions';
import { apiDocumentPort } from '../apiKeyDocumentMedia';
import { apiPhotoPort } from '../apiKeyMedia';
import { loadAnthropicReportModel } from '../anthropicReportModel';
import { syntheticDirectJPEG } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';
import {
  streamFrame as mockStreamFrame,
  textFrames as mockTextFrames,
  textReply,
} from '../testSupport/syntheticApiKeyStream';
import type { ApiHttpRequest } from '../apiKeyProviderTypes';

import {
  descriptor,
  key,
  workspace,
  modelId,
  row,
  query,
  citation,
  searchReply,
  connected,
} from '../testSupport/anthropicWorkspaceDispatchFixture';

const reply = { status: 200, json: textReply('anthropic-api', 'answer') };
const question: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'Synthetic question.' }],
  maxOutputTokens: 512,
};
const document = {
  mediaType: 'text/plain' as const,
  base64: 'c3ludGhldGlj',
  utf8Text: 'synthetic',
  byteCount: 9,
};

const mockStreamRequests: ApiHttpRequest[] = [];
jest.mock('../nativeApiHttpStream', () => ({
  nativeApiHttpStreamTransport: async function* (request: ApiHttpRequest) {
    mockStreamRequests.push(request);
    for (const frame of mockTextFrames('anthropic-api', ['answer']))
      yield mockStreamFrame(frame);
    yield { type: 'end' };
  },
}));

beforeEach(() => {
  mockKeychain.items.clear();
  mockStreamRequests.length = 0;
});

async function collect(
  iterable: AsyncIterable<ProviderResult<LanguageModelStreamEvent>>,
) {
  const events: ProviderResult<LanguageModelStreamEvent>[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

test.each([true, false])(
  'same submitted key carries all actual adapter wires (scoped=%s)',
  async scoped => {
    const { store, credential, model } = await connected(scoped);
    const response = syntheticApiHttp(reply, reply, reply, searchReply, {
      status: 200,
      json: row,
    });
    const { provider } = apiKeyOption(
      descriptor,
      model,
      store,
      credential,
      response.transport,
    );
    const expected = (request: ApiHttpRequest) =>
      scoped
        ? {
            ...request,
            headers: {
              ...request.headers,
              'anthropic-workspace-id': workspace,
            },
          }
        : request;

    expect(await provider.generate(question)).toMatchObject({
      ok: true,
      value: { text: 'answer' },
    });
    expect(provider.reportOutputMaximum?.(modelId)).toBe(2048);
    const inline = apiDocumentPort(provider)!.withDocument(document)!;
    expect(await inline.generate(question)).toMatchObject({
      ok: true,
      value: { text: 'answer' },
    });
    for (const active of [provider, inline]) {
      expect((await collect(active.stream!(question))).at(-1)).toMatchObject({
        ok: true,
        value: { type: 'completed', response: { text: 'answer' } },
      });
    }
    const start = jest.fn(() => true);
    expect(
      await apiPhotoPort(provider)!.port.send({
        jpegBase64s: [syntheticDirectJPEG],
        text: 'caption',
        signal: new AbortController().signal,
        isCurrent: credential.isCurrent,
        beforeNativeStart: start,
      }),
    ).toBe('answer');
    expect(start).toHaveBeenCalledTimes(1);
    expect(await provider.searchPublicWeb!({ query })).toEqual({
      ok: true,
      value: { callCount: 1, text: 'answer', citations: [citation] },
    });

    const report = await loadAnthropicReportModel(
      descriptor,
      store,
      credential,
      'claude-report-synthetic',
      {
        current: credential.isCurrent,
        confirm: async () => credential.isCurrent(),
        membershipOnly: false,
        transport: response.transport,
      },
    );
    expect(report).toMatchObject({
      model: { id: 'claude-report-synthetic', reportOutputMaximum: 2048 },
    });
    const wire = descriptor.wire;
    expect(response.requests).toEqual([
      expected(wire.generateRequest(key, modelId, question)),
      expected(wire.generateRequest(key, modelId, question, document)),
      expected(
        wire.photoRequest!(
          key,
          modelId,
          'caption',
          [syntheticDirectJPEG],
          undefined,
          model.reportOutputMaximum,
        ),
      ),
      expected(
        wire.search!.request(key, modelId, query, model.reportOutputMaximum),
      ),
      expected(wire.reportModelRequest!(key, 'claude-report-synthetic')),
    ]);
    expect(mockStreamRequests).toEqual([
      expected(wire.stream!.request(key, modelId, question)),
      expected(wire.stream!.request(key, modelId, question, document)),
    ]);
    for (const request of [...response.requests, ...mockStreamRequests]) {
      expect(request.headers.authorization).toBe('Bearer ' + key);
      expect(request.url).not.toContain(key);
      expect(request.body ?? '').not.toContain(key);
    }
  },
);
