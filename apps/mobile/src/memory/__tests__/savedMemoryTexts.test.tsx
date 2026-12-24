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

test('each save switch says that AI reads the saved notes, and when they are sent', () => {
  for (const catalog of Object.values(catalogs)) {
    const text = catalog as Record<string, string>;
    for (const setting of [
      'automaticMemory',
      'routineMemory',
      'authoredNoteMemory',
    ])
      expect(text[`settings.${setting}.description`]).toMatch(
        /저장된 메모는 AI가 답할 때 필요하면 찾아 읽어요\. 외부 AI를 쓰면 동의한 범위에서 전송돼요\.$/u,
      );
    // A switch that starts on is not off after a restore, so no text says so.
    for (const setting of ['routineMemory', 'authoredNoteMemory'])
      expect(text[`settings.${setting}.backup`]).toMatch(
        /다른 기기로 복원한 뒤에는 이 설정이 켜져 있는지 다시 확인해 주세요\.$/u,
      );
    expect(text['savedMemory.privacy']).toContain(
      '대화에서 자동으로 저장한 메모',
    );
  }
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
