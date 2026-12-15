import { deferred as hold } from '../../../test-support/deferred';
import { Detail, harness } from '../testSupport/pendingReportDetail';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { GeneratedReportDetail } from '../types';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';

test.each(['no clear', 'clear'] as const)(
  'pending restart after a deletion then %s',
  async mode => {
    const f = harness();
    const held = hold<GeneratedReportDetail>();
    f.read
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({ paragraphs: ['new store result'] });
    const ui = await render(<Detail />);
    try {
      await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
      await f.phase('background');
      await act(() => notifyLocalSourceDeleted('healthkit', new Set(['one'])));
      expect(f.read.mock.calls[0][1].aborted).toBe(true);
      if (mode === 'clear') await act(() => notifyLocalDataCleared());
      await f.phase('active');
      await act(async () => held.resolve({ paragraphs: ['old result'] }));
      expect(screen.queryByText('old result')).toBeNull();
      if (mode === 'clear') {
        expect({
          calls: f.read.mock.calls.length,
          shown: !!screen.queryByText('new store result'),
        }).toEqual({ calls: 1, shown: false });
      } else expect(screen.getByText('new store result')).toBeVisible();
    } finally {
      await ui.unmount();
      f.restore();
    }
  },
);
