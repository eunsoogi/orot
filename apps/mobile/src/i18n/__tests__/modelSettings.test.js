import { resolveLanguage, supportedLanguages, t } from '..';
import { modelSettingsKo } from '../modelSettings';

// Only Korean is currently shipped. Other device languages must retain the same
// safety copy rather than silently losing consent, billing or fallback warnings.
test.each(['ko-KR', 'ko_KR', 'en-US', 'ja-JP', 'fr-FR'])(
  'model settings preserve the shipped catalog for device locale %s',
  locale => {
    expect(supportedLanguages).toEqual(['ko']);
    expect(resolveLanguage(locale)).toBe('ko');
    expect(t('modelSettings.consentContinuing')).toBe(
      modelSettingsKo['modelSettings.consentContinuing'],
    );
    expect(t('modelSettings.listPrivacy')).toContain(
      '통화를 시작하지 않습니다.',
    );
    expect(t('modelSettings.apiPrivacy')).toContain('API 사용 요금');
  },
);

test('saved model warning interpolates the exact model ID without changing the selection', () => {
  expect(
    t('modelSettings.savedModelUnavailable', { model: 'synthetic-model' }),
  ).toBe(
    '저장된 모델 synthetic-model의 현재 사용 가능 여부를 확인하지 못했습니다. 선택은 유지되며 다른 모델로 자동 전환하지 않습니다.',
  );
});
