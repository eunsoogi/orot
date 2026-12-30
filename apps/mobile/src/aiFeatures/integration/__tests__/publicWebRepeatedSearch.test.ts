import { providerSuccess } from '@orot/model-runtime';
import { createPublicWebEvidence } from '../publicWebEvidence';
import {
  publicEvidenceFixture,
  publicResponse,
} from '../testSupport/publicWebEvidenceTestSupport';

test('a web search states when it returned only links already found', async () => {
  const f = publicEvidenceFixture();
  const web = createPublicWebEvidence({
    selected: f.selected,
    consent: f.consent,
  })!;
  let call = 0;
  const search = async () => {
    const batch = await web.tool.search({
      ...f.request,
      operationKey: `tool-${++call}`,
    });
    if ('status' in batch) throw new Error('Unexpected consent request.');
    return batch.coverage.map(row => row.noNewFindings);
  };
  expect(await search()).toEqual([undefined]);
  // Another explanation of the same links is not a new finding.
  f.search.mockResolvedValueOnce(
    providerSuccess({ ...publicResponse, text: 'Another synthetic wording.' }),
  );
  expect(await search()).toEqual([true]);
  // An unusable new address is not a new verified finding.
  f.search.mockResolvedValueOnce(
    providerSuccess({
      ...publicResponse,
      citations: [
        ...publicResponse.citations,
        { title: 'Unsafe', url: 'file:///synthetic/unsafe' },
      ],
    }),
  );
  expect(await search()).toEqual([true]);
  f.search.mockResolvedValueOnce(
    providerSuccess({
      ...publicResponse,
      citations: [{ title: 'New', url: 'https://example.com/new' }],
    }),
  );
  expect(await search()).toEqual([undefined]);
});
