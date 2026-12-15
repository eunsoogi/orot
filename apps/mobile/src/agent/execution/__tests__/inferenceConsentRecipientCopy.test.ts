import { publicWebConsentRequest } from '../../../aiFeatures/integration/publicWebConsentRequest';
import { inferenceConsentCopy } from '../inferenceConsentCopy';

test('public web consent displays only the app separator as a space without changing the receipt identity', () => {
  const request = publicWebConsentRequest(
    {
      provider: { id: 'synthetic' },
      modelId: 'synthetic',
      recipient: '합성·계정',
    },
    'synthetic-run',
    'synthetic query',
    new AbortController().signal,
  );
  expect(inferenceConsentCopy(request).recipient).toBe('합성·계정 공개 웹검색');
  expect(request.recipient).toBe('합성·계정 · 공개 웹검색');
});
