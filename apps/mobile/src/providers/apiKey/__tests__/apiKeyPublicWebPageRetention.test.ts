import { apiKeyMediaFixture } from '../testSupport/apiKeyMediaFixture';
import {
  query,
  searchReply,
} from '../testSupport/syntheticAnthropicSearchFixture';
import {
  firstWebPage,
  thirdWebPage,
  publicWebPageCases,
} from '../../../externalMedicalEvidence/testSupport/publicWebPageFixtures';
import type { PublicWebSource } from '../../../externalMedicalEvidence/publicWebSources';

function response(pages: readonly PublicWebSource[]) {
  return {
    status: 200,
    json: {
      ...searchReply,
      content: [
        searchReply.content[0],
        {
          type: 'text',
          text: 'answer',
          citations: pages.map(page => ({
            type: 'web_search_result_location',
            ...page,
          })),
        },
      ],
    },
  };
}

test.each(publicWebPageCases)(
  'actual selected Anthropic response keeps usable pages: %s',
  async (_name, bad, expected) => {
    const run = apiKeyMediaFixture(
      'anthropic-api',
      response([firstWebPage, bad, thirdWebPage]),
    );
    expect(await run.provider.searchPublicWeb!({ query })).toEqual({
      ok: true,
      value: { text: 'answer', callCount: 1, citations: expected },
    });
    expect(run.requestKey).toHaveBeenCalledTimes(1);
    expect(run.http.requests).toHaveLength(1);
  },
);

test('all invalid pages still refuse the actual provider reply', async () => {
  const run = apiKeyMediaFixture(
    'anthropic-api',
    response([{ title: 'Invalid', url: 'file:///synthetic/private' }]),
  );
  expect(await run.provider.searchPublicWeb!({ query })).toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
  expect(run.http.requests).toHaveLength(1);
});
