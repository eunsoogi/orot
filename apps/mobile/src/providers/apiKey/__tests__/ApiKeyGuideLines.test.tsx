import { render, screen, within } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import { ApiKeyCardNotes } from '../ApiKeyCardNotes';
import { apiKeyCardProvider } from '../apiKeyCardProvider';
import { apiKeyProviders } from '../apiKeyProviderRegistry';

const providers = [
  openAIApiKeyCardProvider,
  ...apiKeyProviders.map(apiKeyCardProvider),
];
const sentences = (line: string) => line.split(/(?<=[.!?])\s+/u);

/** Every text line of the rendered help list, in visual order. */
async function helpLines(provider: (typeof providers)[number]) {
  await render(<ApiKeyCardNotes provider={provider} testID={provider.id} />);
  return within(screen.getByTestId('provider-account-help')).getAllByTestId(
    new RegExp(`^${provider.id}-(recipient|unsupported|notice|billing)$`),
  );
}

test.each(providers.map(provider => [provider.id, provider] as const))(
  '%s help keeps short, separate lines in one shared style',
  async (_, provider) => {
    const lines = await helpLines(provider);
    const texts = lines.map(line => String(line.props.children));
    for (const text of texts)
      expect(sentences(text).length).toBeLessThanOrEqual(2);
    const notices = provider.notices.map(key => String(t(key)));
    expect(texts.filter(text => notices.includes(text))).toEqual(notices);

    // A grouped container would read every line as one accessibility element.
    const help = screen.getByTestId('provider-account-help');
    expect(help.props.accessible).not.toBe(true);
    for (const line of lines) {
      expect(line.props.accessible).not.toBe(false);
      expect(line.props.style).toEqual(lines[0]!.props.style);
      // Long Korean copy and large type wrap instead of being cut.
      expect(line.props.numberOfLines).toBeUndefined();
      expect(line.props.allowFontScaling).not.toBe(false);
      expect(line.props.maxFontSizeMultiplier).toBeUndefined();
    }
  },
);

test('the Anthropic guide names each Console setting on its own line and asks for nothing new', async () => {
  const anthropic = providers.find(({ id }) => id === 'anthropic-api')!;
  const texts = (await helpLines(anthropic)).map(line =>
    String(line.props.children),
  );
  const naming = (name: string) => texts.filter(text => text.includes(name));
  expect(naming('Linked account')).toEqual([
    t('apiKeyCard.linkedAccountGuide'),
  ]);
  expect(naming('Scope')).toEqual([t('apiKeyCard.keyScopeGuide')]);

  const all = texts.join('\n');
  expect(all).toContain('새 키나 관리자 키, 추가 권한은 필요하지 않아요.');
  expect(all).not.toContain('계정 소유자');
  // No instruction to select Organization, create a key or request more access.
  expect(all).not.toMatch(
    /Organization|Personal key|키를 (?:새로 )?(?:만들|발급)|(?:요청|추가|선택)해 주세요|골라 주세요/u,
  );
});
