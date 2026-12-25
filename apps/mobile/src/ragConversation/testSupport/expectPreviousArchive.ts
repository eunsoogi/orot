import { screen, type RenderResult } from '@testing-library/react-native';
import { t } from '../../i18n';

/** Verify the mounted archive stays before the current conversation boundary. */
export async function expectPreviousArchive(
  view: RenderResult,
  {
    first,
    final,
    oldQuestion,
    hasOpening = true,
    sent = false,
  }: {
    first: string;
    final: string;
    oldQuestion: string;
    hasOpening?: boolean;
    /** After a sent message the line names the new session instead. */
    sent?: boolean;
  },
) {
  expect(await screen.findByText(final)).toBeTruthy();
  expect(screen.getAllByText(final)).toHaveLength(1);
  if (hasOpening) expect(screen.getAllByText(first)).toHaveLength(1);
  else expect(screen.queryByText(first)).toBeNull();
  const divider = t(
    sent
      ? 'ragConversation.history.sessionStart'
      : 'ragConversation.history.previousConversation',
  );
  expect(screen.getByText(divider)).toBeTruthy();
  const mounted = JSON.stringify(view.toJSON());
  if (hasOpening)
    expect(mounted.indexOf(first)).toBeLessThan(mounted.indexOf(final));
  expect(mounted.indexOf(final)).toBeLessThan(mounted.indexOf(divider));
  // An earlier turn is drawn like every saved turn, with its copy menu.
  for (const oldText of [oldQuestion, final])
    expect(mounted).toContain(`"copyText":"${oldText}"`);
}
