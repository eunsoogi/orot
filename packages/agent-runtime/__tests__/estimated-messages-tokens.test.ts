import type { LanguageModelMessage, LanguageModelRequest } from '@orot/model-runtime';
import {
  ANALYSIS_RESPONSE_RESERVE,
  estimatedMessagesTokens,
  estimatedTextTokens,
  fitsAnalysisContext,
} from '../src/multiAgent/analysisContextBudget';

const messages: LanguageModelMessage[] = [
  { role: 'system', content: 'Synthetic instruction.' },
  { role: 'user', content: '합성 질문 "quoted" text' },
  {
    role: 'assistant',
    content: 'Synthetic reply',
    toolCalls: [{ id: 'call-1', name: 'lookup', arguments: { q: 'x' } }],
  },
  { role: 'tool', toolCallId: 'call-1', result: { rows: [1, 2, 3] } },
  {
    role: 'user',
    content: [
      { type: 'text', text: 'part text' },
      { type: 'image', mediaType: 'image/png', data: new Uint8Array([1, 2]) },
    ],
  },
];

test('charges text once plus a fixed per-message cost, and adds across messages', () => {
  expect(estimatedMessagesTokens([])).toBe(0);
  const text = '합성 대화 history';
  const single = estimatedMessagesTokens([{ role: 'user', content: text }]);
  expect(single).toBe(estimatedTextTokens(text) + 12);
  expect(estimatedMessagesTokens([{ role: 'assistant', content: '' }])).toBe(12);
  const whole = estimatedMessagesTokens(messages);
  const split = messages.reduce((total, message) => total + estimatedMessagesTokens([message]), 0);
  expect(whole).toBe(split);
});

test('the analysis decision is unchanged: it flips exactly where messages plus the request frame meet the window', () => {
  for (const maxOutputTokens of [undefined, 2048]) {
    const request: LanguageModelRequest = {
      messages,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
    };
    const contract = { ...request };
    Reflect.deleteProperty(contract, 'messages');
    const needed =
      estimatedMessagesTokens(messages) +
      estimatedTextTokens(JSON.stringify(contract)) +
      256 +
      Math.max(ANALYSIS_RESPONSE_RESERVE, maxOutputTokens ?? ANALYSIS_RESPONSE_RESERVE);
    expect(fitsAnalysisContext(request, needed, needed)).toBe(true);
    expect(fitsAnalysisContext(request, needed - 1, needed)).toBe(false);
  }
});
