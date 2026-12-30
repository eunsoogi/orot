import '../../../test-support/mocks/hiddenSymbols';
import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { catalogs, savedMemoryTexts } from '../testSupport/savedMemoryTexts';

test('no Memory text denies in general that AI reads saved items', () => {
  // One sentence is true because it names what it is about.
  const scoped = /^이 화면을 열어도 /u;
  const denial =
    /AI에[^.]*(?:전송|보내)[^.]*않|답변에[^.]*않|AI가 자동으로 쓰는 기억이 아니/u;
  for (const catalog of Object.values(catalogs)) {
    const sentences = Object.entries(catalog)
      .filter(([key]) => /^savedMemory\.|^settings\..*Memory\./u.test(key))
      .flatMap(([, text]) => text.split(/(?<=\.)\s+/u));
    expect(sentences.length).toBeGreaterThan(30);
    expect(
      sentences.filter(text => denial.test(text) && !scoped.test(text)),
    ).toEqual([]);
  }
  expect(denial.test('이 기기에서만 불러오며 AI에 전송하지 않아요.')).toBe(
    true,
  );
});

test('the texts say that AI reads the saved notes, and when they are sent', () => {
  for (const catalog of Object.values(catalogs))
    expect(catalog).toMatchObject({
      'settings.automaticMemory.description':
        '대화에서 직접 말한 내용 중 앞으로도 쓸모 있는 것을 AI가 스스로 골라 이 기기의 기억에 바로 저장해요. 병력, 알레르기, 복용 약, 가족력 같은 건강 정보와 선호, 습관, 계획이 포함돼요. 비밀번호, 인증 정보, 주민등록번호 같은 식별 번호는 저장하지 않아요. 저장된 기억은 AI가 답할 때 필요하면 찾아 읽어요. 외부 AI를 쓰면 동의한 범위에서 전송돼요.',
      'settings.automaticMemory.retention':
        '끄면 AI가 스스로 저장하지 않아요. 직접 기억해 달라고 하면 그때는 저장해요. 이미 저장된 기억은 기억 화면에서 보고 삭제할 수 있어요.',
      'savedMemory.privacy':
        '이 화면을 열 때는 기억을 이 기기에서만 불러와요. AI가 기억을 읽는 범위는 모델 설정의 전송 동의를 따라요.',
    });
});

test('the Memory screen shows the whole text to everyone, on every model', async () => {
  await render(<SavedMemoryBrowser load={async () => []} />);
  const text = screen.getByText(t('savedMemory.privacy'));
  expect(text.props.numberOfLines).toBeUndefined();
  expect(text.props.accessible).not.toBe(false);
  expect(text.props.accessibilityElementsHidden).not.toBe(true);
  expect(text.props.allowFontScaling).not.toBe(false);
  // No placeholder: there is nothing a selected model could change.
  for (const copy of savedMemoryTexts.flatMap(Object.values))
    expect(copy).not.toMatch(/[{}]/u);
});
