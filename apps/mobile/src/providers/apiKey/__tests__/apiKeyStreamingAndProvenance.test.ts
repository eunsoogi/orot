import { createPublicWebEvidence } from '../../../aiFeatures/integration/publicWebEvidence';
import { protectedExternalReferences } from '../../../aiFeatures/integration/protectedExternalReferences';
import { createResearchArtifactDiscovery } from '../../../aiFeatures/integration/researchArtifactDiscovery';
import {
  publicEvidenceFixture,
  publicResponse,
} from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiHttpStreamPacket } from '../apiKeyProviderTypes';
import {
  streamCases,
  streamFrame,
  streamKey,
  streamRequest,
} from '../testSupport/syntheticApiKeyStream';

async function collect(
  iterable: AsyncIterable<unknown>,
): Promise<readonly unknown[]> {
  const events: unknown[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

describe.each(streamCases)('streaming rollout matrix for $id', ({ id }) => {
  const descriptor = apiKeyProviderDescriptor(id)!;

  it('exposes streaming and waits for model output before signaling response start', async () => {
    const packets: ApiHttpStreamPacket[] = [
      { type: 'open' },
      { type: 'failure' },
    ];
    const provider = createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'synthetic-model',
      catalogModel: {
        id: 'synthetic-model',
        displayName: 'Synthetic Model',
        reportOutputMaximum: 23456,
      },
      modelDisplayName: 'Synthetic Model',
      requestKey: async () => streamKey,
      streamTransport: async function* () {
        for (const packet of packets) yield packet;
      },
    });
    expect(provider.capabilities.streaming).toBe(true);
    expect(descriptor.unsupportedFeatures).not.toContain('streaming');
    const started = jest.fn();
    const events = await collect(
      provider.stream!(streamRequest, { onResponseStarted: started }),
    );
    expect(events).toEqual([
      {
        ok: false,
        error: expect.objectContaining({ code: 'provider_unavailable' }),
      },
    ]);
    expect(started).not.toHaveBeenCalled();
  });

  it('signals response start once on a validated structured stream completion', async () => {
    const frames =
      id === 'anthropic-api'
        ? [
            {
              type: 'message_start',
              message: { type: 'message', usage: { input_tokens: 7 } },
            },
            {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'text', text: '' },
            },
            {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: '{"ok":true}' },
            },
            { type: 'content_block_stop', index: 0 },
            {
              type: 'message_delta',
              delta: { stop_reason: 'end_turn' },
              usage: { output_tokens: 2 },
            },
            { type: 'message_stop' },
          ]
        : [
            {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: '{"ok":true}' }] },
                },
              ],
            },
          ];
    const provider = createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'synthetic-model',
      catalogModel: {
        id: 'synthetic-model',
        displayName: 'Synthetic Model',
        reportOutputMaximum: 23456,
      },
      modelDisplayName: 'Synthetic Model',
      requestKey: async () => streamKey,
      streamTransport: async function* () {
        yield { type: 'open' };
        for (const item of frames) yield streamFrame(item);
        yield { type: 'end' };
      },
    });
    const started = jest.fn();
    const events = await collect(
      provider.stream!(
        {
          messages: streamRequest.messages,
          responseFormat: {
            name: 'flag',
            schema: {
              type: 'object',
              properties: { ok: { type: 'boolean' } },
              required: ['ok'],
              additionalProperties: false,
            },
          },
        },
        { onResponseStarted: started },
      ),
    );
    expect(events).toMatchObject([
      {
        ok: true,
        value: {
          type: 'completed',
          response: { structuredOutput: { ok: true } },
        },
      },
    ]);
    expect(started).toHaveBeenCalledTimes(1);
  });
});

test('records Claude public search provenance without ChatGPT hardcoding and keeps legacy snapshot compatibility', async () => {
  const claude = apiKeyProviderDescriptor('anthropic-api')!;
  const run = publicEvidenceFixture();
  const web = createPublicWebEvidence({
    ...run,
    selected: {
      ...run.selected,
      provider: { ...run.selected.provider, id: claude.id },
      recipient: claude.recipient,
    },
    now: () => '2026-12-14T11:00:00.000Z',
  })!;
  const batch = await web.tool.search(run.request, {} as never);
  if ('status' in batch) throw new Error('Expected public web batch');
  expect(batch.items[0]?.locator).toMatchObject({
    kind: 'public_web_search',
    provider: claude.recipient,
  });
  const ref = referenceOnly(batch.items[0]!);
  expect(web.validates(ref)).toBe(true);
  expect(() =>
    protectedExternalReferences('public-web', {
      version: 1,
      destination: 'public-web',
      sequence: 1,
      references: [
        {
          ...ref,
          locator: {
            ...(ref.locator as object),
            provider: 'ChatGPT web search',
          },
        },
      ],
    }),
  ).not.toThrow();
  expect(() =>
    protectedExternalReferences('public-web', {
      version: 1,
      destination: 'public-web',
      sequence: 1,
      references: [
        { ...ref, locator: { ...(ref.locator as object), provider: '   ' } },
      ],
    }),
  ).toThrow('Invalid external provenance.');

  const db = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(db.database);
    const storage = createResearchArtifactStorage(db.database);
    await storage.append(
      [
        {
          createdAt: '2026-12-14T11:00:00.000Z',
          originFeature: 'record_conversation',
          providerId: claude.id,
          modelId: 'claude-synthetic',
          source: {
            kind: 'public_web_search',
            sources: publicResponse.citations,
            status: 'historical_snapshot',
            retrievedAt: '2026-12-14T11:00:00.000Z',
          },
          generatedText: 'Synthetic Claude cited explanation.',
        },
      ],
      await storage.currentGeneration(),
    );
    const discovery = createResearchArtifactDiscovery(storage);
    const page = await discovery.search({
      query: 'Synthetic Claude',
      limit: 1,
    });
    const detail = await discovery.read(page.items[0]!.id);
    expect(detail?.sources[0]?.locator).toMatchObject({
      kind: 'public_web_search',
      provider: claude.recipient,
    });
  } finally {
    db.close();
  }
});
