import { decodeConversationArtifact } from '../conversationArtifactCodec';
import * as evidence from '../../aiFeatures/integration/evidenceUtils';

import {
  serialized,
  serializedPersonal,
} from '../../../test-support/conversationDecodeFixture';

test.each([
  [100, 'external', serialized],
  [500, 'external', serialized],
  [1332, 'external', serialized],
  [1332, 'personal', serializedPersonal],
] as const)(
  'decodes %i matching %s citations unchanged, and serializes each once',
  (count, _kind, build) => {
    const input = build(count);
    const spy = jest.spyOn(evidence, 'stableJson');
    try {
      const start = performance.now();
      const decoded = decodeConversationArtifact(input);
      const ms = performance.now() - start;
      expect(decoded).toEqual(JSON.parse(input));
      expect(spy.mock.calls).toHaveLength(count * 2);
      expect(decoded?.citations).toHaveLength(count);
      console.log(JSON.stringify({ count, ms, calls: spy.mock.calls.length }));
    } finally {
      spy.mockRestore();
    }
  },
);
