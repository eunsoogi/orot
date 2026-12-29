import { t, type TranslationKey } from '..';
import { ko } from '../ko';

test.each<[TranslationKey, string]>([
  [
    'ragConversation.failureOverseasTransferUnselected',
    '국외 이전 동의를 선택하지 않아 보내지 않았어요. 설정 > 개인정보에서 선택한 뒤 다시 시도해 주세요.',
  ],
  [
    'settings.dietRecordSharing.searchUnavailable',
    '식단 기록 공유만 변경할 수 없어요. 설정 > 개인정보에서 기존 전송 동의를 직접 철회할 수 있어요.',
  ],
  [
    'modelSettings.liveResponsesConsentNotice',
    '기존 OpenAI API 계정을 사용하며 음성 통화와 별도로 API 사용료가 발생할 수 있어요. 모든 외부 전송 동의는 설정 > 개인정보에서 한 번에 철회할 수 있어요.',
  ],
  [
    'modelSettings.consentContinuing',
    '모델 선택을 확인하면 이 계정과 모델의 위 전송 범위에 계속 동의합니다. 같은 범위의 새 기록도 포함하며 채팅이나 통화마다 다시 묻지 않습니다. 설정 > 개인정보에서 철회할 수 있고 계정, 모델 또는 전송 범위가 바뀌면 다시 동의해야 합니다. 공개 검색의 별도 수신자에게는 이 동의가 적용되지 않습니다.',
  ],
  [
    'ragConversation.file.settingsConsentRequired',
    '설정의 기능별 모델에서 대화 모델을 선택해 저장을 누른 뒤, 외부 전송 동의 화면에서 동의하세요. 또는 첨부 파일을 제거해 주세요.',
  ],
  [
    'modelSettings.liveVoiceConsentNotice',
    '같은 계정과 모델로 음성 대화를 시작할 때 다시 묻지 않아요. 설정 > 개인정보에서 철회할 수 있어요.',
  ],
])('%s names the new place of the consent', (key, text) => {
  expect(t(key as 'settings.privacy')).toBe(text);
});

test('the settings summary ends with the new place', () => {
  expect(t('settings.externalTransferPrivacy')).toMatch(
    /동의는 설정 > 개인정보에서 철회하거나 초기화할 수 있어요\.$/,
  );
});

test('the consent for conversation photos names the new place', () => {
  expect(ko['ragConversation.photo.imageSettingsConsent']).toContain(
    '설정 > 개인정보에서 다음 전송에 대한 동의를 철회할 수 있습니다.',
  );
});

test('no text says that consent is withdrawn in the model settings', () => {
  const stale = Object.entries(ko)
    .filter(([, text]) =>
      /(기능별 모델|모델 설정)에서 [^.]*(철회|지울|초기화|동의를 변경)/.test(
        String(text),
      ),
    )
    .map(([key]) => key);
  expect(stale).toEqual([]);
});
