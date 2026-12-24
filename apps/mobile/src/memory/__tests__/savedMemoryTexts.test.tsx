import '../../../test-support/mocks/hiddenSymbols';
import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { catalogs, savedMemoryTexts } from '../testSupport/savedMemoryTexts';

test('no Memory text denies in general that AI reads saved items', () => {
  // Two sentences are true because they name what they are about.
  const scoped = /^(?:이 화면을 열어도|이 설정으로 저장한 메모 자체는) /u;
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
