import { ExternalReadFailedError } from '@orot/agent-runtime';
import { createPublicWebEvidence } from '../../../aiFeatures/integration/publicWebEvidence';
import { publicEvidenceFixture } from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { apiPhotoPort } from '../apiKeyMedia';
import { apiKeyMediaFixture as fixture } from '../testSupport/apiKeyMediaFixture';
import {
  citation,
  citedReply,
  query,
  searchReply,
} from '../testSupport/syntheticAnthropicSearchFixture';
import { syntheticDirectJPEG } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';

test.each([
  ['max_tokens', 'output_length_limit'],
  ['model_context_window_exceeded', 'context_limit'],
] as const)(
  'direct Claude photo and public search reject genuine %s without partial text',
  async (stop_reason, code) => {
    const reply = { status: 200, json: { ...searchReply, stop_reason } };
    const photo = fixture('anthropic-api', reply);
    const onFailure = jest.fn();
    expect(
      await apiPhotoPort(photo.provider)!.port.send({
        jpegBase64s: [syntheticDirectJPEG],
        text: 'synthetic caption',
        signal: new AbortController().signal,
        isCurrent: () => true,
        onFailure,
      }),
    ).toBeNull();
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ code, answered: true }),
    );
    const search = fixture('anthropic-api', reply);
    const result = await search.provider.searchPublicWeb!({ query });
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain(citation.url);
    const run = publicEvidenceFixture();
    const governed = fixture('anthropic-api', reply);
    const web = createPublicWebEvidence({
      ...run,
      selected: governed.input.selected,
      recoverUnavailable: true,
    })!;
    await expect(web.tool.search(run.request)).rejects.toBeInstanceOf(
      ExternalReadFailedError,
    );
    expect(web.snapshot().references).toHaveLength(0);
  },
);

test('a direct photo or search with no declared maximum and no metadata owner does not dispatch', async () => {
  const photo = fixture('anthropic-api', citedReply, true, null);
  const onFailure = jest.fn();
  expect(
    await apiPhotoPort(photo.provider)!.port.send({
      jpegBase64s: [syntheticDirectJPEG],
      text: 'synthetic caption',
      signal: new AbortController().signal,
      isCurrent: () => true,
      onFailure,
    }),
  ).toBeNull();
  expect(onFailure).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'provider_catalog_refresh_required' }),
  );
  const search = fixture('anthropic-api', citedReply, true, null);
  expect(await search.provider.searchPublicWeb!({ query })).toMatchObject({
    ok: false,
    error: { code: 'provider_catalog_refresh_required' },
  });
  expect([...photo.http.requests, ...search.http.requests]).toHaveLength(0);
});
