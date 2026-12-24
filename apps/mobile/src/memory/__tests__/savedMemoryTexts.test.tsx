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
    expect(sentences.length).toBeGreaterThan(50);
    expect(
      sentences.filter(text => denial.test(text) && !scoped.test(text)),
    ).toEqual([]);
  }
  expect(denial.test('이 기기에서만 불러오며 AI에 전송하지 않아요.')).toBe(
    true,
  );
});

test('the texts say that AI reads the saved notes, and when they are sent', () => {
  // A switch that starts on is not off after a restore, so no backup text says so.
  for (const catalog of Object.values(catalogs))
    expect(catalog).toMatchObject({
      'settings.routineMemory.description':
        '읽기나 공부처럼 직접 말한 일부 반복 습관을 이 기기의 보호된 메모에 자동으로 저장해요. 건강 기록이나 AI 답변은 이 설정으로 저장하지 않아요. 저장된 메모는 AI가 답할 때 필요하면 찾아 읽어요. 외부 AI를 쓰면 동의한 범위에서 전송돼요.',
      'settings.authoredNoteMemory.description':
        'AI가 앞으로도 유용하다고 판단한 내 프로젝트, 계획, 관심사처럼 직접 말한 내용을 이 기기의 보호된 메모에 자동으로 저장해요. AI 답변, 건강 정보, 개인정보, 비밀번호는 저장 대상으로 삼지 않아요. 저장된 메모는 AI가 답할 때 필요하면 찾아 읽어요. 외부 AI를 쓰면 동의한 범위에서 전송돼요.',
      'settings.automaticMemory.description':
        '이 설정을 켜면 직접 말한 답변 길이, 언어 등 일부 선호를 이 기기의 보호된 메모에 자동으로 저장할 수 있어요. 이 설정으로 건강 정보를 저장하거나 AI 외부 전송 권한을 바꾸지는 않아요. 저장된 메모는 AI가 답할 때 필요하면 찾아 읽어요. 외부 AI를 쓰면 동의한 범위에서 전송돼요.',
      'settings.routineMemory.backup':
        '이미 저장된 습관 메모는 암호화된 iOS 백업에 포함될 수 있어요. 다른 기기로 복원한 뒤에는 이 설정이 켜져 있는지 다시 확인해 주세요.',
      'settings.authoredNoteMemory.backup':
        '저장된 메모는 암호화된 iOS 백업에 포함될 수 있어요. 다른 기기로 복원한 뒤에는 이 설정이 켜져 있는지 다시 확인해 주세요.',
      'savedMemory.privacy':
        "이 화면을 열어도 AI에 전송되지 않아요. AI는 답변할 때 과거 건강 기록, '사용자가 직접 말한 내용'으로 표시된 기억, 대화에서 자동으로 저장한 메모, 검토한 진료 질문, 저장된 보고서, 이전 대화를 찾아 읽을 수 있어요. 외부 AI를 쓰면 읽은 내용이 동의한 범위에서 전송돼요.",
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
