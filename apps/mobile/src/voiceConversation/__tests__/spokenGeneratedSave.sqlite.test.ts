import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { AppState } from 'react-native';
import { typedGeneratedSave } from '../../aiFeatures/integration/testSupport/typedGeneratedSave';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { t } from '../../i18n';

let phase: typeof AppState.currentState;
beforeEach(() => {
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});

type Options = NonNullable<Parameters<typeof typedGeneratedSave>[2]>;
type Tool = Parameters<typeof typedGeneratedSave>[0];
const speak = (tool: Tool, providerId: string, options: Options = {}) =>
  typedGeneratedSave(tool, providerId, { ...options, spoken: true });
const tools = generatedSaveDeclarations.map(({ name }) => name);
const models = [APPLE_PROVIDER_ID, 'chatgpt-plan:synthetic', 'anthropic-api'];
const commands = [
  ['remember-conversation-answer', '이 답변 기억해 줘'],
  ['remember-daily-report', '이 일일 보고서를 보관해 주세요'],
  ['remember-possibilities-report', '이 질병 가능성 보고서를 저장해 줘'],
  ['remember-health-summary', '그 건강 요약 기억해 줘'],
  ['remember-visit-questions', '진료 질문 저장해 줘'],
] as const;

describe.each(models)('spoken saves on %s', providerId => {
  test.each(commands)(
    'saves exactly the stored original and then says so: %s',
    async (tool, request) => {
      const result = await speak(tool, providerId, { request });
      expect(result.confirm).toHaveBeenCalledTimes(1);
      expect(result.saved).toEqual([result.id]);
      expect(result.outcome).toMatchObject({ committedAnswerMemory: true });
      expect(result.answer).toContain(
        tool === 'remember-conversation-answer'
          ? t('historyDisplay.savedConversationMemory')
          : t('savedMemory.generatedReportSaved'),
      );
      const typed = await typedGeneratedSave(tool, providerId, { request });
      expect(typed.saved).toEqual([typed.id]);
      expect(typed.outcome).toEqual(result.outcome);
    },
  );
});

test.each<[string, Options]>([
  ['the user declines', { approve: false }],
  ['the original changes', { meanwhile: original => original.change() }],
  [
    'the app leaves the foreground',
    {
      meanwhile: () => {
        AppState.currentState = 'background';
      },
    },
  ],
])('keeps and claims nothing when %s', async (_, options) => {
  for (const tool of tools) {
    const result = await speak(tool, 'anthropic-api', options);
    expect([tool, result.saved]).toEqual([tool, []]);
    expect(result.confirm).toHaveBeenCalledTimes(1);
    expect(result.answer).toBeUndefined();
    AppState.currentState = 'active';
  }
});

test.each(commands)(
  'says that nothing was saved when none is stored: %s',
  async (tool, request) => {
    const result = await speak(tool, 'anthropic-api', {
      request,
      nothingStored: true,
    });
    expect(result.answer).toBe(t('savedMemory.missingGeneratedTarget'));
    expect(result.generate).not.toHaveBeenCalled();
    expect(result.saved).toEqual([]);
  },
);
