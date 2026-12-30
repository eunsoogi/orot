import { t, type TranslationKey } from '..';
import {
  overseasTransferNotice,
  privacyPolicyNotice,
} from '../../privacy/privacyNotices';
import { ko } from '../ko';

test.each<[TranslationKey, string]>([
  [
    'ragConversation.failureOverseasTransferUnselected',
    '국외 이전 동의가 없어 보내지 않았어요. 모델 설정에서 모델을 저장할 때 동의한 뒤 다시 시도해 주세요.',
  ],
  [
    'modelSettings.liveResponsesConsentNotice',
    '기존 OpenAI API 계정을 사용하며 음성 통화와 별도로 API 사용료가 발생할 수 있어요. 모든 외부 전송 동의는 설정 > 개인정보 처리방침에서 한 번에 철회할 수 있어요.',
  ],
  [
    'modelSettings.consentContinuing',
    '모델 선택을 확인하면 이 계정과 모델의 위 전송 범위에 계속 동의합니다. 같은 범위의 새 기록도 포함하며 채팅이나 통화마다 다시 묻지 않습니다. 설정 > 개인정보 처리방침에서 철회할 수 있고 계정, 모델 또는 전송 범위가 바뀌면 다시 동의해야 합니다. 공개 검색의 별도 수신자에게는 이 동의가 적용되지 않습니다.',
  ],
  [
    'ragConversation.file.settingsConsentRequired',
    '설정의 기능별 모델에서 대화 모델을 선택해 저장을 누른 뒤, 외부 전송 동의 화면에서 동의하세요. 또는 첨부 파일을 제거해 주세요.',
  ],
])('%s names the new place of the consent', (key, text) => {
  expect(t(key as 'settings.privacyPolicy')).toBe(text);
});

test('the settings summary says when a consent is asked and where it is withdrawn', () => {
  expect(t('settings.externalTransferSummary')).toBe(
    '외부 전송 동의는 모델 설정을 저장할 때 한 번에 받아요. 동의를 철회했거나 받는 곳·계정·보내는 정보의 종류와 범위가 달라지면 다음 저장에서 다시 물어요. 동의 내역에는 전송 원문 대신 해시값만 저장해요.',
  );
  expect(t('settings.externalTransferPrivacy')).toMatch(
    / 받는 곳과 범위는 모델 설정을 저장할 때 동의 화면에서 확인하고, 동의는 설정 > 개인정보 처리방침에서 철회할 수 있어요\.$/,
  );
});

test('no text names a place, a group or a control that is gone', () => {
  const notices = [privacyPolicyNotice, overseasTransferNotice];
  const shown = JSON.stringify([ko, notices]);
  expect(shown).not.toMatch(
    /설정 > 개인정보에서|통합 동의|동의 내역을? 지|처리방침 확인|기능마다|따로 동의|보내기 전 외부 전송 동의 화면(?!에서 실제 받는 곳)/,
  );
  expect(shown).not.toMatch(/동의[^."]*초기화/);
  const text = JSON.stringify(notices);
  for (const sentence of [
    '국외 이전 동의는 모델 설정을 저장할 때 외부 전송 동의 화면에서 선택합니다. 이 문서를 읽는 것만으로는 동의가 저장되지 않습니다.',
    '국외 이전 동의 여부도 문서 버전과 함께 저장합니다.',
    '기기 설정에서 접근 권한을 바꾸고, 오롯의 설정 > 개인정보 처리방침에서 전송 동의를 철회할 수 있습니다. 국외 이전 동의의 선택을 풀면 저장된 동의와 자동 승인이 해제됩니다. 다음 외부 전송에는 다시 동의해야 합니다.',
    '외부 전송 동의는 설정 > 개인정보 처리방침에서 철회할 수 있으며, 이때 외부 AI와 외부 검색 동의가 함께 철회됩니다.',
  ])
    expect(text).toContain(sentence);
});

test('the consent for conversation photos names the new place', () => {
  expect(ko['ragConversation.photo.imageSettingsConsent']).toContain(
    '설정 > 개인정보 처리방침에서 다음 전송에 대한 동의를 철회할 수 있습니다.',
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
