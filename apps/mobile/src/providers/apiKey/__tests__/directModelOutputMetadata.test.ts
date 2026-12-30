import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyOption } from '../apiKeySelectionOptions';
import { apiPhotoPort } from '../apiKeyMedia';
import {
  syntheticDirectJPEG,
  setupPhotoSend,
} from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationPhotoImageSend } from '../../../aiFeatures/integration/sendConversationPhotoImage';
import { createPublicWebEvidence } from '../../../aiFeatures/integration/publicWebEvidence';
import { publicEvidenceFixture } from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { readySelection } from '../../selection/selectedAiProviderResolution';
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
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';

const endpoint = 'https://api.anthropic.com/v1/models/' + modelId;
const details: ApiHttpResponse = {
  status: 200,
  json: { ...row, max_tokens: 23_456 },
};
const photoReply = {
  status: 200,
  json: {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'answer' }],
  },
};
beforeEach(() => mockKeychain.items.clear());

const paths = ['photo', 'search'] as const;
type Path = (typeof paths)[number];

async function bound(
  path: Path,
  transport: Parameters<typeof apiKeyOption>[4],
  scoped = true,
) {
  const { store, credential, model } = await connected(scoped, null);
  expect(model.reportOutputMaximum).toBeUndefined();
  const option = apiKeyOption(descriptor, model, store, credential, transport);
  const { provider } = option;
  const selected = readySelection({ providerId: provider.id, modelId }, [
    option,
  ]);
  if (selected.status !== 'ready')
    throw new Error('Expected synthetic ready selected model');
  const controller = new AbortController();
  const onFailure = jest.fn();
  const start = jest.fn(() => true);
  let routeCurrent = true;
  const send = () =>
    path === 'photo'
      ? apiPhotoPort(provider)!.port.send({
          jpegBase64s: [syntheticDirectJPEG],
          text: 'synthetic caption',
          signal: controller.signal,
          isCurrent: () => routeCurrent && credential.isCurrent(),
          beforeNativeStart: start,
          onFailure,
        })
      : provider.searchPublicWeb!({ query }, { signal: controller.signal });
  return {
    selected,
    send,
    store,
    controller,
    onFailure,
    start,
    retireRoute: () => {
      routeCurrent = false;
    },
  };
}

test.each(
  paths.flatMap(path => [true, false].map(scoped => [path, scoped] as const)),
)(
  '%s recovers the selected missing mandatory output fact without extra disclosure (scoped=%s)',
  async (path, scoped) => {
    const http = syntheticApiHttp(
      details,
      path === 'photo' ? photoReply : searchReply,
    );
    const operation = await bound(path, http.transport, scoped);
    const result = await operation.send();
    expect(result).toEqual(
      path === 'photo'
        ? 'answer'
        : {
            ok: true,
            value: { callCount: 1, text: 'answer', citations: [citation] },
          },
    );
    expect(http.requests).toHaveLength(2);
    const [metadata, outbound] = http.requests;
    expect(metadata).toMatchObject({ method: 'GET', url: endpoint });
    expect(metadata!.body).toBeUndefined();
    expect(outbound).toMatchObject({
      method: 'POST',
      url: 'https://api.anthropic.com/v1/messages',
    });
    expect(JSON.parse(outbound!.body!)).toMatchObject({
      model: modelId,
      max_tokens: 23_456,
    });
    for (const request of http.requests) {
      expect(request.headers.authorization).toBe('Bearer ' + key);
      expect(request.headers['anthropic-workspace-id']).toBe(
        scoped ? workspace : undefined,
      );
      expect(request.body ?? '').not.toContain(key);
    }
    expect(operation.start).toHaveBeenCalledTimes(path === 'photo' ? 1 : 0);
  },
);

test.each(paths)(
  '%s refuses malformed metadata without making a disclosure',
  async path => {
    const http = syntheticApiHttp({
      ...details,
      json: { ...row, max_tokens: 0 },
    });
    const operation = await bound(path, http.transport);
    const result = await operation.send();
    if (path === 'photo') {
      expect(result).toBeNull();
      expect(operation.onFailure).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'malformed_response' }),
      );
    } else {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'malformed_response' },
      });
    }
    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]!.body).toBeUndefined();
    expect(operation.start).not.toHaveBeenCalled();
  },
);

test.each(
  paths
    .flatMap(path => ['abort', 'key'].map(mode => [path, mode] as const))
    .concat([['photo', 'route']]),
)(
  '%s never dispatches after the metadata owner is retired by %s',
  async (path, mode) => {
    let release!: (reply: ApiHttpResponse) => void;
    let entered!: () => void;
    const underway = new Promise<void>(resolve => {
      entered = resolve;
    });
    const pending = new Promise<ApiHttpResponse>(resolve => {
      release = resolve;
    });
    const transport = jest.fn(async (request: ApiHttpRequest) => {
      expect(request.method).toBe('GET');
      expect(request.body).toBeUndefined();
      entered();
      return pending;
    });
    const operation = await bound(path, transport);
    const result = operation.send();
    await underway;
    if (mode === 'abort') operation.controller.abort();
    else if (mode === 'key')
      await operation.store.saveKey('synthetic-replacement');
    else operation.retireRoute();
    release(details);
    if (path === 'photo') expect(await result).toBeNull();
    else expect(await result).toMatchObject({ ok: false });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(operation.start).not.toHaveBeenCalled();
  },
);

test('a missing maximum never initiates metadata or photo/search disclosure before the existing consent', async () => {
  const http = syntheticApiHttp(details);
  const photo = await bound('photo', http.transport);
  const { input } = setupPhotoSend({ approve: false });
  await expect(
    createConversationPhotoImageSend({
      ...input,
      selected: photo.selected,
    })(),
  ).resolves.toMatchObject({ status: 'refused' });
  const search = await bound('search', http.transport);
  const run = publicEvidenceFixture();
  run.authorize.mockResolvedValueOnce('renewal_required');
  const web = createPublicWebEvidence({ ...run, selected: search.selected })!;
  await expect(web.tool.search(run.request)).resolves.toEqual({
    status: 'consent_required',
  });
  expect(http.requests).toHaveLength(0);
});
