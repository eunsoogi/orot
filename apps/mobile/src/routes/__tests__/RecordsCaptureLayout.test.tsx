import '../../../test-support/mocks/hiddenSymbols';
import { render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { RecordsHeading, RecordsRouteEntries } from '../RecordsRouteEntries';

const original = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
afterEach(() => Dimensions.set(original));

test.each([1, 1.5, 3.571])(
  'keeps the same heading without a capture action at scale %s',
  async fontScale => {
    Dimensions.set({
      window: { ...original.window, width: 393, fontScale },
      screen: { ...original.screen, width: 393, fontScale },
    });
    await render(<RecordsHeading />);
    const title = screen.getByTestId('records-title');
    expect(title).toHaveStyle({ fontSize: 34, fontWeight: '700' });
    expect(title.props.allowFontScaling).not.toBe(false);
    expect(title.props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('records-hub-header')).toHaveStyle({
      flexWrap: 'wrap',
      flexDirection: 'row',
      gap: 12,
    });
    expect(screen.queryByRole('button', { name: '새 상담 녹음' })).toBeNull();
    expect(screen.queryByTestId('records-capture-actions')).toBeNull();
    expect(screen.queryByTestId('symptoms-open')).toBeNull();
  },
);

test.each([
  [900, 1, 3],
  [390, 1, 3],
  [390, 2, 7],
] as const)(
  'reflows the material directory at width %s and text scale %s',
  async (width, fontScale, rowCount) => {
    Dimensions.set({
      window: { ...original.window, width, fontScale },
      screen: { ...original.screen, width, fontScale },
    });
    await render(
      <RecordsRouteEntries
        onOpenSavedRecordings={jest.fn()}
        onOpenHealthLibrary={jest.fn()}
        onOpenSchedule={jest.fn()}
        onOpenManualHistory={jest.fn()}
        onOpenGeneratedReports={jest.fn()}
        onOpenSavedResearch={jest.fn()}
        onOpenImportedMedicalDocuments={jest.fn()}
        medicalDocumentOpening={false}
        medicalDocumentDisabled={false}
        onImportMedicalDocument={jest.fn()}
        onImportMedicalPhoto={jest.fn()}
      />,
    );
    expect(
      screen.getByText('대화에서 생성한 자료').props.numberOfLines,
    ).toBeUndefined();
    expect(screen.getByTestId('records-open-generated-reports')).toHaveStyle({
      flexBasis: 0,
      flexGrow: 1,
      minHeight: 56,
    });
    expect(screen.getAllByTestId('records-material-launcher-row')).toHaveLength(
      rowCount,
    );
    expect(screen.queryByTestId('saved-memory-browser')).toBeNull();
    expect(screen.queryByTestId('generated-report-browser')).toBeNull();
  },
);
