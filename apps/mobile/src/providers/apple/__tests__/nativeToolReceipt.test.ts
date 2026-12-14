import { serializeAppleRequest } from '../serializeRequest';

test('uses the same compact receipt for the native callback and prompt without duplicating current facts', () => {
  const call = {
    id: 'held-call',
    name: 'read_records',
    arguments: { query: 'synthetic' },
  };
  const receipt = {
    contentLocation: 'current_task_messages',
    evidenceIds: ['evidence-1'],
    coverage: [{ sourceKind: 'personal_record', returnedCount: 1 }],
    conflicts: [],
  };
  const native = serializeAppleRequest({
    messages: [
      {
        role: 'user',
        content: JSON.stringify({
          records: [
            { evidenceId: 'evidence-1', content: 'Synthetic complete fact.' },
          ],
        }),
      },
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', toolCallId: call.id, result: receipt },
    ],
  });
  expect(native).not.toHaveProperty('nativeToolInstructions');
  expect(native.nativeToolCalls).toEqual([call]);
  expect(native.nativeToolResults).toEqual([
    { toolCallId: call.id, result: receipt },
  ]);
  expect(native.prompt).toContain(
    'Tool result held-call: ' + JSON.stringify(receipt),
  );
  expect(native.prompt.split('Synthetic complete fact.')).toHaveLength(2);
});

test.each(['auto', 'required'] as const)(
  'retains the complete guided instructions and exactly one native tool inventory, choice=%s',
  toolChoice => {
    const messages = [
      { role: 'system' as const, content: 'Keep the authored search policy.' },
      {
        role: 'user' as const,
        content: 'Read the supplied synthetic sources.',
      },
    ];
    const plain = serializeAppleRequest({ messages });
    const request = serializeAppleRequest({
      messages,
      ...(toolChoice === 'required' ? { toolChoice } : {}),
      tools: [
        {
          name: 'local-personal-records',
          description:
            'Read current local evidence within the requested scope.',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' } },
          },
        },
        {
          name: 'external-medical-research',
          description:
            'Find public research using only generic medical concepts.',
          inputSchema: {
            type: 'object',
            properties: { topic: { type: 'string' } },
          },
        },
      ],
    });
    expect(request.nativeToolInstructions).toBe(plain.instructions);
    expect(request.instructions).toBe(
      plain.instructions +
        '\n\nAvailable tools:\n' +
        'local-personal-records: Read current local evidence within the requested scope.\n' +
        'external-medical-research: Find public research using only generic medical concepts.',
    );
    expect(
      request.nativeTools.map(({ name, description, parameters }) => ({
        name,
        description,
        arguments:
          parameters.kind === 'object'
            ? parameters.properties.map(p => p.name)
            : [],
      })),
    ).toEqual([
      {
        name: 'local-personal-records',
        description: 'Read current local evidence within the requested scope.',
        arguments: ['query'],
      },
      {
        name: 'external-medical-research',
        description:
          'Find public research using only generic medical concepts.',
        arguments: ['topic'],
      },
    ]);
    expect(request.nativeToolChoice).toBe(toolChoice);
    expect(request.prompt).toBe(plain.prompt);
    expect(request.schema).toBeDefined();
  },
);

test('preserves distinct legacy and native labels when a tool has no authored description', () => {
  const request = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Synthetic request.' }],
    tools: [
      {
        name: 'read_records',
        description: '   ',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
  });
  expect(request.instructions).toBe(
    request.nativeToolInstructions +
      '\n\nAvailable tools:\nread_records: No description provided.',
  );
  expect(request.nativeTools[0]?.description).toBe(
    'Run the requested evidence operation.',
  );
});
