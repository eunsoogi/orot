import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { t } from '../../i18n';
import { apiKeyModels } from '../testSupport/apiKeyModelSend';
import { rememberInApp } from '../testSupport/rememberInApp';

const models = [
  APPLE_PROVIDER_ID,
  'chatgpt-plan:owner:synthetic',
  ...apiKeyModels,
];
const statement = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const words = `${statement} 이 내용을 기억해 줘.`;

describe.each([
  ['typed', false],
  ['spoken', true],
] as const)('a %s remember request', (_, spoken) => {
  test.each(models)(
    'is saved once with the proof the app gives %s',
    async providerId => {
      const result = await rememberInApp(providerId, {
        words,
        statement,
        spoken,
      });
      expect(result.asked).toEqual([statement]);
      expect(result.steps).toEqual(['model', 'save']);
      expect(result.saved).toEqual([statement]);
      expect(result.shown).toBe(t('historyDisplay.savedConversationMemory'));
      if (spoken) expect(result.answer).toBe(result.shown);
    },
  );

  test.each(models)(
    'keeps and claims nothing on %s when the user declines',
    async providerId => {
      const result = await rememberInApp(providerId, {
        words,
        statement,
        spoken,
        decline: true,
      });
      expect(result.asked).toEqual([statement]);
      expect(result.saved).toEqual([]);
      expect(result.shown).not.toContain(modelReply);
      expect(result.answer).toBeUndefined();
    },
  );

  test.each(models)(
    'never shows a claim from %s when it calls no save',
    async providerId => {
      const result = await rememberInApp(providerId, { words, spoken });
      expect(result.asked).toEqual([]);
      expect(result.saved).toEqual([]);
      expect(result.shown).not.toContain(modelReply);
      expect(result.answer).toBeUndefined();
    },
  );
});
