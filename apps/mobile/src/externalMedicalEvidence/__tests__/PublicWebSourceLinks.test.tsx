import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Appearance, Linking } from 'react-native';
import { appColors } from '../../layout/appColors';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { appRadii } from '../../layout/appRadii';
import { ConversationSources } from '../../ragConversation/ConversationSources';
import { EvidenceLinks } from '../../diseaseHypotheses/DiseaseEvidenceLinks';
import {
  webReference,
  publicResponse,
} from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

test.each(['light', 'dark'] as const)(
  'keeps every actual web source clickable in conversation under %s appearance',
  async appearance => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue(appearance);
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const local = jest.fn();
    await render(
      <ConversationSources
        references={[webReference]}
        onOpenSource={local}
        onLinkError={jest.fn()}
      />,
    );
    expect(screen.queryByText(/Europe PMC/u)).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(2);
    for (const source of publicResponse.citations) {
      await fireEvent.press(
        screen.getByLabelText(`웹 출처 열기 ${source.title}`),
      );
      expect(open).toHaveBeenCalledWith(source.url);
    }
    expect(local).not.toHaveBeenCalled();
  },
);

test('summary citations retain all source links after JSON serialization', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const restored = JSON.parse(JSON.stringify(webReference));
  await render(
    <EvidenceLinks
      title="뒷받침하는 근거"
      references={[restored]}
      onOpenSource={jest.fn()}
    />,
  );
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(2);
  for (const link of links)
    expect(link).toHaveStyle({ borderRadius: appRadii.xxl, minHeight: 44 });
  await fireEvent.press(
    screen.getByLabelText(`웹 출처 열기 ${publicResponse.citations[1]!.title}`),
  );
  expect(open).toHaveBeenCalledWith(publicResponse.citations[1]!.url);
});

// Keep the unsafe protocol case as inert test data while retaining the literal URL at runtime.
const unsafeJavascriptUrl = ['javascript', 'alert(1)'].join(':');

test.each([
  'file:///private/source',
  unsafeJavascriptUrl,
  'https://user:secret@example.org',
])('never opens an unsafe saved source %s', async url => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const error = jest.fn();
  await render(
    <ConversationSources
      references={[
        {
          ...webReference,
          locator: {
            kind: 'public_web_search',
            sources: [{ url, title: 'Unsafe' }],
          },
        },
      ]}
      onOpenSource={jest.fn()}
      onLinkError={error}
    />,
  );
  await fireEvent.press(screen.getByLabelText('웹 출처 확인 불가'));
  expect(error).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
});

test('reports an operating-system link failure without relabelling the source as a paper', async () => {
  jest
    .spyOn(Linking, 'openURL')
    .mockRejectedValue(new Error('Synthetic unavailable browser'));
  const error = jest.fn();
  await render(
    <ConversationSources
      references={[webReference]}
      onOpenSource={jest.fn()}
      onLinkError={error}
    />,
  );
  await fireEvent.press(screen.getAllByRole('link')[0]!);
  await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/Europe PMC/u)).toBeNull();
});

test.each([false, true])(
  'mixed source rows count pages in existing order when wrap=%s',
  async wrap => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const local = jest.fn();
    const later = { ...reference, evidenceId: 'synthetic-later' };
    const props = {
      references: [reference, webReference, later],
      onOpenSource: local,
      onLinkError: jest.fn(),
      testIDPrefix: 'mixed',
      wrap,
    };
    const view = await render(<ConversationSources {...props} />);
    const row = within(screen.getByTestId('rag-conversation-sources'));
    const first = row.getByTestId('mixed-citation-0');
    expect(first).toBeTruthy();
    expect(row.getAllByRole('link')).toHaveLength(1);
    expect(row.getAllByRole('link')[0]!.props.accessibilityLabel).toBe(
      `웹 출처 열기 ${publicResponse.citations[0]!.title}`,
    );
    expect(row.queryByTestId('mixed-citation-2')).toBeNull();
    const more = row.getByRole('button', { name: '근거 2개 더 보기' });
    expect(more).toHaveStyle({
      backgroundColor: appColors.surface,
      minHeight: 44,
      borderRadius: appRadii.xxl,
      maxWidth: wrap ? '100%' : 210,
    });
    await view.rerender(<ConversationSources {...props} controlsDisabled />);
    await fireEvent.press(
      row.getByRole('button', { name: '근거 2개 더 보기' }),
    );
    expect(row.getAllByRole('link')).toHaveLength(1);
    await view.rerender(<ConversationSources {...props} />);
    await fireEvent.press(
      row.getByRole('button', { name: '근거 2개 더 보기' }),
    );
    expect(row.queryByRole('button', { name: '근거 2개 더 보기' })).toBeNull();
    const links = row.getAllByRole('link');
    expect(links.map(link => link.props.accessibilityLabel)).toEqual(
      publicResponse.citations.map(source => `웹 출처 열기 ${source.title}`),
    );
    for (const link of links) await fireEvent.press(link);
    expect(open.mock.calls.map(([url]) => url)).toEqual(
      publicResponse.citations.map(source => source.url),
    );
    await fireEvent.press(row.getByTestId('mixed-citation-0'));
    await fireEvent.press(row.getByTestId('mixed-citation-2'));
    expect(local.mock.calls.map(([source]) => source)).toEqual([
      reference,
      later,
    ]);
    await view.unmount();
  },
);
