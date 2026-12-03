import { act, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import RecordingExportPanel from '../RecordingExportPanel';
import {
  createServices,
  original,
  source,
} from '../recordingExportTestFixtures';

test('gives both inline export descriptions full card width at accessible text sizes', async () => {
  const initial = Dimensions.get('window');
  const { transcriptService, exportService } = createServices([original]);
  try {
    await act(async () =>
      Dimensions.set({ window: { ...initial, width: 390, fontScale: 3.571 } }),
    );
    const view = await render(
      <RecordingExportPanel
        recordingSourceId={source.id}
        transcriptService={transcriptService}
        exportService={exportService}
      />,
    );
    for (const kind of ['audio', 'transcript']) {
      const action = await screen.findByTestId('recording-export-' + kind);
      expect(action).toHaveStyle({
        flexDirection: 'column',
        alignItems: 'stretch',
      });
      expect(
        action
          .queryAll(node => typeof node.props.symbolName === 'string')
          .map(symbol => symbol.props.symbolName),
      ).toEqual([
        kind === 'audio' ? 'waveform' : 'doc.text',
        'square.and.arrow.up',
        'chevron.right',
      ]);
    }
    expect(
      screen.getByText('녹음한 원본 음성 파일을 선택한 앱으로 공유해요.'),
    ).toBeTruthy();
    expect(
      screen.getByText('최신 전사 텍스트를 선택한 앱으로 공유해요.'),
    ).toBeTruthy();
    await act(async () =>
      Dimensions.set({ window: { ...initial, fontScale: 1 } }),
    );
    expect(screen.getByTestId('recording-export-audio')).toHaveStyle({
      flexDirection: 'row',
    });
    await view.unmount();
  } finally {
    await act(async () => Dimensions.set({ window: initial }));
  }
});
