import '../../../test-support/mocks/bottomSafeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  AppState,
  Dimensions,
  Linking,
  StyleSheet,
  type AppStateStatus,
} from 'react-native';
import { t } from '../../i18n';
import { privacyNoticeVersion } from '../privacyNoticeVersion';
import { overseasTransferNotice, privacyPolicyNotice } from '../privacyNotices';
import { SettingsPrivacyRoute } from '../../routes/SettingsPrivacyRoute';

describe('Privacy notices and neutral summary', () => {
  const originalWindow = Dimensions.get('window');

  afterEach(async () => {
    jest.restoreAllMocks();
    await act(async () => {
      Dimensions.set({ window: originalWindow, screen: originalWindow });
    });
  });

  test('renders read-only privacy and overseas notices without fixed vendor, placeholders, or operator fields', async () => {
    await render(<SettingsPrivacyRoute policy />);

    const summary = screen.getByTestId('settings-privacy-policy-summary');
    expect(summary).toHaveTextContent(
      /기기 내 모델로만 분석할 때는 개인정보를 외부로 전송하지 않아요/,
    );
    expect(summary).not.toHaveTextContent(/OpenAI|ChatGPT/);

    expect(screen.getByTestId('settings-privacy-policy-document')).toBeTruthy();
    expect(
      screen.getByTestId('settings-privacy-external-transfer'),
    ).toBeTruthy();
    expect(screen.queryByTestId('inference-consent-clear')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);

    // Confirm shipped notice content matches actual code paths and omits bracketed placeholders.
    const texts = [privacyPolicyNotice, overseasTransferNotice].flatMap(doc => [
      doc.draftStatus,
      doc.title,
      doc.localOnlyLead,
      doc.unifiedConsentLead,
      ...doc.sections.flatMap(section => [
        section.heading,
        ...(section.paragraphs ?? []),
        ...(section.items ?? []).flatMap(item => [
          item.title,
          item.summary,
          item.detail ?? '',
          item.link?.label ?? '',
        ]),
        ...(section.links ?? []).map(link => link.label),
      ]),
    ]);
    const serialized = texts.join('\n');
    expect(serialized).not.toMatch(/\[[^\]]+\]|[{}]/u);
    // Each full text starts with the one fixed line that says it is a draft.
    const draft =
      '시행 전 검토안입니다. 문의처, 시행일, 받는 곳별 세부 사항은 확정한 뒤 추가합니다.';
    for (const id of [
      'settings-privacy-policy-document',
      'settings-privacy-external-transfer',
    ])
      expect(
        within(screen.getByTestId(id)).getAllByText(/./)[0],
      ).toHaveTextContent(draft);
    expect(serialized.split(draft)).toHaveLength(3);
    // Every consent is asked on the one sheet of a save. The meaning is the same, so a
    // stored choice for this version still counts.
    expect(serialized).not.toContain('별도 동의');
    expect(t('medicalAppointments.remoteNotice')).not.toContain('별도 동의');
    expect(privacyNoticeVersion).toBe('2026-12-29-draft-3');
    expect(serialized.replaceAll(draft, '')).not.toMatch(
      /시행 전|검토안|확인 필요|정식 명칭|편집자 참고/u,
    );
    expect(serialized).toContain('긴 변 512픽셀 이하');
    expect(serialized).toContain('긴 변 최대 1,440픽셀');
    expect(serialized).toContain('Europe PMC');
    expect(serialized).toContain('ChatGPT 또는 Anthropic Claude API의 웹 검색');
    expect(serialized).toContain('Apple Private Cloud Compute');
    expect(serialized).toContain('PDF나 UTF-8 TXT 파일 원본');
    expect(serialized).toContain('Hugging Face');
    expect(serialized).toContain(
      'Anthropic Claude API 또는 Google Gemini API를 사용하면',
    );
    // The three newest backups stay whatever their age, so no limit is promised.
    expect(serialized).toContain('4주보다 오래 남을 수 있습니다');
    expect(serialized).toContain('새 백업을 만들 때 기기마다 최근 백업 3개');
    expect(serialized).not.toMatch(/최대 4주|영국/u);
    expect(serialized).toContain(
      '기기에 저장했다는 이유만으로 운영자가 해당 내용을 열람하는 것은 아닙니다.',
    );
    expect(serialized).not.toContain('오롯 측에서 열람하지 않습니다');
    // The minimum age is a paragraph of its own in the first section.
    expect(privacyPolicyNotice.sections[0]).toMatchObject({
      heading: '1. 적용 범위',
      paragraphs: expect.arrayContaining([
        '오롯은 만 14세 이상만 이용할 수 있습니다. 만 14세 미만 아동은 이용 대상이 아니며, 법정대리인 동의 절차를 두지 않습니다.',
      ]),
    });
    expect(
      overseasTransferNotice.sections.find(({ heading }) =>
        heading.startsWith('3.'),
      )?.paragraphs?.[1],
    ).toBe(
      '동의에 근거하는 이전은 정보를 보내기 전 외부 전송 동의 화면에서 실제 받는 곳, 사용할 모델, 전송 범위를 확인할 수 있습니다. 선택한 서비스의 최신 약관과 개인정보 처리방침도 함께 확인해 주세요.',
    );
    expect(t('settings.externalTransferPrivacy')).toBe(
      '기기 내 모델로만 분석할 때는 개인정보를 외부로 전송하지 않아요. 외부 AI를 사용하면 질문과 동의한 범위의 기록·첨부 자료가 선택한 AI 서비스로 전송돼요. 받는 곳과 범위는 보내기 전 외부 전송 동의 화면에서 확인하고, 동의는 설정 > 개인정보에서 철회하거나 초기화할 수 있어요.',
    );
  });

  test('supports large Dynamic Type, accessible links, and preserves display across AppState return', async () => {
    Dimensions.set({
      window: { ...originalWindow, width: 390, height: 844, fontScale: 3 },
      screen: { ...originalWindow, width: 390, height: 844, fontScale: 3 },
    });
    let listener: ((next: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, fn) => {
      listener = fn as (next: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    const openURL = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('offline'));

    await render(<SettingsPrivacyRoute policy />);

    expect(screen.getAllByRole('header').length).toBeGreaterThanOrEqual(10);
    for (const node of screen.getAllByText(/./)) {
      expect(node.props.numberOfLines).toBeUndefined();
      expect(node.props.allowFontScaling).not.toBe(false);
      expect(node.props.maxFontSizeMultiplier).toBeUndefined();
    }

    const link = screen.getByTestId('privacy-notice-link-kisa-privacy');
    expect(
      StyleSheet.flatten(link.props.style)?.minHeight,
    ).toBeGreaterThanOrEqual(44);
    await fireEvent.press(link);
    expect(openURL).toHaveBeenCalledWith('https://privacy.kisa.or.kr/');
    expect(
      await screen.findByTestId('privacy-notice-link-error-kisa-privacy'),
    ).toBeTruthy();

    await act(async () => {
      listener?.('inactive');
      listener?.('background');
      listener?.('active');
    });
    expect(screen.getByTestId('settings-privacy-policy-document')).toBeTruthy();
    expect(
      screen.getByTestId('settings-privacy-external-transfer'),
    ).toBeTruthy();
    expect(
      screen.getByTestId('privacy-notice-link-error-kisa-privacy'),
    ).toBeTruthy();
  });
});
