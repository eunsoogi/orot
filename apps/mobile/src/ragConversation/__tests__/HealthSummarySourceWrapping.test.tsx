import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, Linking } from 'react-native';
import { HealthSummaryCard } from '../HealthSummaryCard';
import { ConversationSources } from '../ConversationSources';
import { ReportA2UISection } from '../ReportA2UISection';
import { appColors } from '../../layout/appColors';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import {
  flat,
  longWebTitle,
  renderCard,
  summary,
  web,
} from '../testSupport/healthSummaryReadingFixtures';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

test('a section without sources shows no source strip; disabled sources stay inert but named', async () => {
  const onOpenSource = jest.fn();
  const view = await renderCard(summary(), onOpenSource);
  const sections = screen.getAllByTestId('report-a2ui-reading-section');
  expect(
    within(sections[1]!).queryByTestId('rag-conversation-sources'),
  ).toBeNull();
  await view.unmount();

  // A withdrawn report keeps its sources visible but cannot open them.
  await render(
    <HealthSummaryCard
      result={summary()}
      presentation="reader"
      testIDPrefix="withdrawn"
      controlsDisabled
      onOpenSource={onOpenSource}
      onLinkError={jest.fn()}
    />,
  );
  const pill = screen.getByTestId('withdrawn-section-0-citation-0');
  expect(pill.props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(pill);
  expect(onOpenSource).not.toHaveBeenCalled();
});

test('archived citations with long saved names wrap whole, and an empty archive shows no strip', async () => {
  const open = jest.fn();
  const longSaved =
    '합성 검사 결과지 2026년 10월 첫째 주 혈액 검사와 소변 검사 결과 페이지 3';
  await render(
    <HealthSummaryCard
      result={summary(
        {},
        {
          archivedSummaryRevision: 'synthetic-revision',
          archivedSectionCitations: [
            [{ ordinal: 0, kind: 'personal_record', title: longSaved }],
            [],
          ],
        },
      )}
      presentation="reader"
      testIDPrefix="archived"
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
      openArchivedCitation={open}
    />,
  );
  const pill = screen.getByTestId('archived-section-0-citation-0');
  expect(pill.props.accessibilityLabel).toBe(longSaved);
  expect(within(pill).getByText(longSaved).props.numberOfLines).toBeUndefined();
  expect(flat(pill)).toMatchObject({ maxWidth: '100%' });
  await fireEvent.press(pill);
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({ ordinal: 0, title: longSaved }),
  );
  const sections = screen.getAllByTestId('report-a2ui-reading-section');
  expect(
    within(sections[1]!).queryByTestId('rag-conversation-sources'),
  ).toBeNull();
});

test('a wrapped web source shows its whole title and opens the same URL', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(undefined as never);
  await render(
    <ConversationSources
      references={[web]}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
      wrap
    />,
  );
  const link = screen.getByRole('link', {
    name: `웹 출처 열기 ${longWebTitle}`,
  });
  expect(
    within(link).getByText(`웹 ${longWebTitle}`).props.numberOfLines,
  ).toBeUndefined();
  await fireEvent.press(link);
  expect(openURL).toHaveBeenCalledWith('https://example.org/synthetic/page');
  openURL.mockRestore();
});

describe('other reports keep the shared look', () => {
  test('a section without the reading appearance keeps the tinted key card and one evidence text', async () => {
    await render(
      <ReportA2UISection
        section={{
          title: '오늘의 핵심',
          paragraphs: ['합성 핵심 요약'],
          notes: ['합성 메모'],
          evidence: '근거 기록 2건',
          emphasis: true,
        }}
        fallback={null}
      />,
    );
    const keyCard = screen.getByTestId('conversation-a2ui-card');
    expect(flat(keyCard)).toMatchObject({
      padding: 12,
      backgroundColor: appColors.primarySoft,
    });
    expect(screen.queryByTestId('report-a2ui-reading-section')).toBeNull();
    expect(flat(screen.getByText('합성 핵심 요약'))).toMatchObject({
      fontSize: 15,
    });
    const row = screen.getByTestId('conversation-a2ui-row');
    expect(flat(row).flexWrap).toBeUndefined();
    expect(within(row).getByText('근거 기록 2건')).toBeVisible();
  });

  test('conversation sources without wrap keep the one-line horizontal strip', async () => {
    await render(
      <ConversationSources
        testIDPrefix="chat"
        references={[reference, web]}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    const strip = screen.getByTestId('rag-conversation-sources');
    expect(strip.props.horizontal).toBe(true);
    const pill = screen.getByTestId('chat-citation-0');
    expect(flat(pill).maxWidth).toBe(210);
    expect(within(pill).getByText(/건강 기록/).props.numberOfLines).toBe(1);
    const link = screen.getByRole('link', { name: /웹 출처 열기/ });
    expect(within(link).getByText(/웹 /).props.numberOfLines).toBe(1);
    expect(within(link).getByText(/…$/)).toBeVisible();
  });
});
