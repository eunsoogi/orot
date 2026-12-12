import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { t } from '../../i18n';
import { appSpacing } from '../../layout/appSpacing';
import { GeneratedReportDetailPresentation } from '../GeneratedReportDetailPresentation';
import { generatedReportCopy } from '../text';
import type { GeneratedReportDetail, GeneratedReportRow } from '../types';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

const row: GeneratedReportRow = {
  key: 'conversation:synthetic',
  id: 'synthetic',
  origin: 'conversation',
  kind: 'daily_report',
  createdAt: '2035-04-01T07:25:00.000Z',
  unavailable: false,
};
const target = {
  sessionId: 'synthetic-session',
  sessionVersion: 0,
  turnId: 'synthetic-report',
  createdAt: row.createdAt,
};
const citation = { ordinal: 0, kind: 'personal_record' } as const;

test.each([
  { width: 320, fontScale: 3.12, sources: true },
  { width: 840, fontScale: 1, sources: true },
  { width: 320, fontScale: 3.12, sources: false },
])(
  'keeps saved evidence and reader spacing at $width pt / $fontScale font scale (sources: $sources)',
  async ({ width, fontScale, sources }) => {
    Dimensions.set({ window: { ...original, width, fontScale } });
    const onOpenCitation = jest.fn();
    let current = false;
    const detail: GeneratedReportDetail = {
      warning: '합성 저장 자료 안내',
      paragraphs: [],
      dailyReport: {
        title: t('dailyReport.title'),
        sections: [
          {
            title: t('dailyReport.focus.takeaway'),
            content: '보관된 합성 보고서 본문입니다.',
            ...(sources ? { evidenceCount: 2 } : {}),
          },
        ],
      },
      ...(sources
        ? { conversationSources: { target, citations: [citation] } }
        : {}),
    };
    await render(
      <GeneratedReportDetailPresentation
        row={row}
        state={{ status: 'ready', detail, generation: 1 }}
        onRetry={jest.fn()}
        isCurrent={() => current}
        onOpenCitation={onOpenCitation}
      />,
    );
    const content = screen.getByTestId('generated-report-detail');
    expect(StyleSheet.flatten(content.props.style)).toEqual({
      gap: appSpacing.md,
      minWidth: 0,
    });
    const surface = within(content).getByTestId('saved-template-text-surface');
    expect(
      within(surface).getByText('보관된 합성 보고서 본문입니다.'),
    ).toBeVisible();
    expect(within(surface).queryByText('합성 저장 자료 안내')).toBeNull();
    if (!sources) {
      expect(screen.queryByTestId('conversation-a2ui-row')).toBeNull();
      expect(
        screen.getByText(generatedReportCopy.sourceNavigationUnavailable),
      ).toBeVisible();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
      return;
    }
    const evidence = within(surface).getByTestId('conversation-a2ui-row');
    expect(StyleSheet.flatten(evidence.props.style)).toMatchObject({
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'flex-start',
      gap: appSpacing.sm,
    });
    const label = within(evidence).getByText(
      t('conversationTemplate.evidenceCount', { count: 2 }),
    );
    expect(label.props.numberOfLines).toBeUndefined();
    expect(label.props.allowFontScaling).toBe(true);
    const press = () =>
      fireEvent.press(screen.getByTestId('generated-report-source-citation-0'));
    await press();
    expect(onOpenCitation).not.toHaveBeenCalled();
    current = true;
    await press();
    expect(onOpenCitation).toHaveBeenCalledWith(
      { target, ordinal: 0 },
      citation,
    );
  },
);
