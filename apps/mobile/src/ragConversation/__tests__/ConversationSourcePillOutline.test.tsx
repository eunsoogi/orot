import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { ConversationSourceMetadataPill } from '../ConversationSourcePill';
import { ConversationSources } from '../ConversationSources';
import type { SavedArchivedCitation } from '../savedArchivedCitations';

const stored = [
  '첫 번째 합성 근거',
  '두 번째 합성 근거',
  '세 번째 합성 근거',
].map((title, ordinal): SavedArchivedCitation => ({
  kind: 'personal_record',
  ordinal,
  title,
}));

test.each([false, true])(
  'citations and overflow do not paint a persistent outline (wrap=%s)',
  async wrap => {
    const open = jest.fn();
    const view = (controlsDisabled: boolean) => (
      <ConversationSources
        references={[]}
        testIDPrefix="synthetic"
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
        archived={{ citations: stored, open }}
        controlsDisabled={controlsDisabled}
        wrap={wrap}
      />
    );
    const mounted = await render(view(false));
    const pill = screen.getByRole('button', { name: stored[0]!.title });
    const more = screen.getByRole('button', { name: '근거 1개 더 보기' });
    for (const control of [pill, more]) {
      const style = StyleSheet.flatten(control.props.style);
      expect(style.borderWidth ?? 0).toBe(0);
      expect(style).toMatchObject({
        backgroundColor: appColors.surface,
        borderRadius: appRadii.xxl,
        minHeight: 44,
        maxWidth: wrap ? '100%' : 210,
      });
    }
    const row = screen.getByTestId('rag-conversation-sources');
    expect(Boolean(row.props.horizontal)).toBe(!wrap);
    await fireEvent.press(pill);
    expect(open).toHaveBeenCalledWith(stored[0]);
    await mounted.rerender(view(true));
    expect(pill).toBeDisabled();
    expect(more).toBeDisabled();
    await fireEvent.press(pill);
    await fireEvent.press(more);
    expect(screen.queryByText(stored[2]!.title!)).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
    await mounted.rerender(view(false));
    await fireEvent.press(more);
    await fireEvent.press(
      screen.getByRole('button', { name: stored[2]!.title }),
    );
    expect(open).toHaveBeenLastCalledWith(stored[2]);
    expect(
      screen.queryByRole('button', { name: '근거 1개 더 보기' }),
    ).toBeNull();
  },
);

test('historical source metadata preserves title punctuation without an added separator', async () => {
  const caption = '합성·이름';
  const detail = '2034-12-20';
  const label = `${caption} ${detail}`;
  const view = await render(
    <ConversationSourceMetadataPill caption={caption} detail={detail} />,
  );

  expect(screen.getByText(label)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();

  await view.rerender(<ConversationSourceMetadataPill caption={caption} />);
  expect(screen.getByText(caption)).toBeVisible();
});
