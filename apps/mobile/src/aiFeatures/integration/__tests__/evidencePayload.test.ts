import { boundRagConversationHistory } from '../evidencePayload';
import {
  jsonByteLength,
  utf8ByteLength,
  MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
} from '../evidenceUtils';
import { selectedHealthRecordsFit } from '../selectedHealthRecordEvidence';
import type { EvidenceItem } from '@orot/agent-runtime';

test('counts Korean and supplementary Unicode text as UTF-8 bytes', () => {
  expect(utf8ByteLength('A한😀')).toBe(8);
  expect(jsonByteLength({ content: '한' })).toBe(17);
});

test('preserves all user history beyond the former turn, character and byte ceilings', () => {
  const messages = Array.from({ length: 12 }, (_, index) => ({
    role: 'user' as const,
    content: `${index}:` + '한😀'.repeat(2000),
  }));
  expect(boundRagConversationHistory(messages)).toEqual(messages);
});

test('discarded assistant prose does not consume the user history allowance', () => {
  const question = '앞선 질문';
  const history = boundRagConversationHistory([
    { role: 'user', content: question },
    ...Array.from({ length: 6 }, () => ({
      role: 'assistant' as const,
      content: '삭제된 건강 정보'.repeat(1_000),
    })),
    { role: 'user', content: '다음 질문' },
  ]);

  expect(history[0]).toEqual({ role: 'user', content: question });
  expect(JSON.stringify(history)).not.toContain('삭제된 건강 정보');
});

test('selected evidence retains the existing exact serialized UTF-8 size boundary', () => {
  const item: EvidenceItem = {
    sourceKind: 'personal_record',
    sourceId: 's1',
    sourceRevision: 'sr1',
    evidenceId: 'e1',
    evidenceRevision: 'er1',
    locator: { kind: 'local-evidence', token: 'e1' },
    effectiveTime: null,
    reviewState: 'unknown',
    content: 'selected_health_records: 한😀 "synthetic"',
  };
  const padding = MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES - jsonByteLength([item]);
  const batch = (change: number) => [
    { ...item, content: item.content + 'x'.repeat(padding + change) },
  ];
  for (const change of [-1, 0, 1]) {
    expect(jsonByteLength(batch(change))).toBe(
      MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES + change,
    );
    expect(selectedHealthRecordsFit(batch(change))).toBe(change <= 0);
  }
});
