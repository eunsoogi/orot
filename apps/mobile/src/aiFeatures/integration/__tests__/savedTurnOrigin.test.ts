import type { ConversationColdResumeDescriptor } from '../../../storage/conversationColdResumeDescriptor';
import { captureTurnOrigin, readTurnOrigin } from '../savedTurnOrigin';

const view = (name: string) => ({
  id: 'local-personal-records',
  inputSchema: { properties: { view: { enum: ['health_overview', name] } } },
});
const saved = (
  reconstruction: object,
  tools: readonly object[] = [],
  request = 'Synthetic question',
) =>
  ({
    request,
    exactInput: JSON.stringify({ tools }),
    reconstruction: { invocation: { actions: [] }, ...reconstruction },
  }) as unknown as ConversationColdResumeDescriptor;
const data = { findSavedRecordings: async () => [] };

test.each([
  [{ inputOrigin: 'composer' }],
  [{ inputOrigin: 'composer', memoryCommand: true }],
  [{ inputOrigin: 'shortcut' }],
  [{ spokenRequest: true }],
  [{}],
] as const)('the origin written with a point is read back: %p', origin => {
  expect(
    readTurnOrigin(saved({ origin: captureTurnOrigin(origin) }), data),
  ).toEqual(origin);
});

test('an old point with a view that only a typed question gets was typed', () => {
  const tools = [view('overview_steps')];
  expect(readTurnOrigin(saved({}, tools), data)).toEqual({
    inputOrigin: 'composer',
  });
  expect(
    readTurnOrigin(
      saved({}, tools, '나는 매일 아침 물을 두 잔 마셔. 기억해 줘.'),
      data,
    ),
  ).toEqual({ inputOrigin: 'composer', memoryCommand: true });
});

const recording = { id: 'local-saved-recording-transcript' };
const own = { id: 'remember-current-user-statement' };
test.each([
  ['nothing that only the own words of a person get', {}, [], data, true],
  ['the recording tool of a spoken question', {}, [recording], data, false],
  [
    'a save that only the own words of a person get',
    { invocation: { actions: [own] } },
    [],
    data,
    false,
  ],
  ['no recordings, so its tools say nothing', {}, [], {}, false],
  [
    'a literature request, so its tools say nothing',
    { publicSearch: { literatureOnly: true } },
    [],
    data,
    false,
  ],
] as const)(
  'an old point without a typed view, with %s',
  (_name, reconstruction, tools, local, suggested) => {
    const read = () => readTurnOrigin(saved(reconstruction, tools), local);
    if (suggested) expect(read()).toEqual({ inputOrigin: 'shortcut' });
    else expect(read).toThrow('The origin of the saved question is not known.');
  },
);
