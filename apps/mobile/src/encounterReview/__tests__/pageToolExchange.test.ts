import type { LanguageModelRequest } from '@orot/model-runtime';
import { pageToolExchange } from '../pageToolExchange';

const page: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Synthetic instruction.' },
    { role: 'user', content: 'Synthetic transcript.' },
  ],
};

test('only a marked repeat of the same page request is sent again', () => {
  const exchange = pageToolExchange();
  expect(exchange.project(page, true)).toBeUndefined();
  const wire = exchange.project(page);
  expect(wire).toBe(page);
  // A replay that the runtime did not ask for is refused.
  expect(exchange.project(page)).toBeUndefined();
  expect(exchange.project(page, true)).toBe(wire);
  const changed = {
    messages: [...page.messages, { role: 'user' as const, content: 'More.' }],
  };
  expect(exchange.project(changed, true)).toBeUndefined();
});
