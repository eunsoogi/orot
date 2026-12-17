import type {
  LanguageModelMessage,
  LanguageModelRequest,
} from '@orot/model-runtime';

// Synthetic requests in the layout produced by the ordered Conversation writer:
// invariant system policy and authorized tools, then history, per-call guidance
// and the new turn. No real key, account or model is used.
const system: LanguageModelMessage[] = [
  { role: 'system', content: 'Synthetic shared policy.' },
  { role: 'system', content: 'Synthetic tool policy.' },
];
const tools: LanguageModelRequest['tools'] = [
  {
    name: 'read_records',
    description: 'Synthetic read-only tool.',
    inputSchema: { type: 'object', properties: { day: { type: 'string' } } },
  },
];
const capacity = (left: number): LanguageModelMessage => ({
  role: 'user',
  content: `Synthetic capacity ${left}`,
});
const turn = (text: string): LanguageModelMessage => ({
  role: 'user',
  content: text,
});
const lookup: LanguageModelMessage[] = [
  {
    role: 'assistant',
    content: '',
    toolCalls: [{ id: 'call_1', name: 'read_records', arguments: {} }],
  },
  { role: 'tool', toolCallId: 'call_1', result: { count: 1 } },
];

export const first: LanguageModelRequest = {
  messages: [...system, capacity(2), turn('First synthetic question.')],
  tools,
  toolChoice: 'required',
  conversationPrefix: { hasHistory: false },
};
export const continued: LanguageModelRequest = {
  messages: [
    ...system,
    capacity(1),
    turn('First synthetic question.'),
    ...lookup,
  ],
  tools,
  conversationPrefix: { hasHistory: false },
};
export const exhausted: LanguageModelRequest = {
  messages: [
    ...system,
    { role: 'user', content: 'Synthetic budget exhausted.' },
    capacity(0),
    turn('First synthetic question.'),
    ...lookup,
  ],
  tools,
  toolChoice: 'none',
  conversationPrefix: { hasHistory: false },
};
export const second: LanguageModelRequest = {
  messages: [
    ...system,
    { role: 'user', content: 'Synthetic history block.' },
    capacity(2),
    turn('Second synthetic question.'),
  ],
  tools,
  conversationPrefix: { hasHistory: true },
};
