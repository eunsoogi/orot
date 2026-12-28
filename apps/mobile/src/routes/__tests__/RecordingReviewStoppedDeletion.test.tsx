import '../../../test-support/mocks/safeArea';
import {
  deleteId,
  exportId,
  installRecordingReviewPrompts,
  reviewService,
} from '../testSupport/recordingReviewActionFixture';
import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { useRecordingSelection } from '../../recording/RecordingSelectionContext';
import { stopDeletionOf } from '../../storage/testSupport/stoppedDeletionRows';
import { RecordingReviewRoute } from '../RecordingReviewRoute';

installRecordingReviewPrompts();

test('the detail of a stopped deletion shows its failure and a new deletion, not the recording', async () => {
  // The mocked selection is a plain function that always gives one object.
  const readSelection = useRecordingSelection;
  await stopDeletionOf(readSelection().selection!.summary.source);
  const restore = jest.spyOn(reviewService, 'restore');
  const controller = createNavigationController<'root' | 'review'>('root');
  controller.push('review');
  await render(
    <NavigationRouteAdapter controller={controller} compactChrome>
      {({ route, ownership }) =>
        route.name === 'review' ? (
          <RecordingReviewRoute
            reviewService={reviewService}
            routeOwner={ownership}
          />
        ) : null
      }
    </NavigationRouteAdapter>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    t('recording.library.deleteError'),
  );
  expect(screen.getByTestId('recording-detail-title')).toHaveTextContent(
    'Synthetic recording',
  );
  expect(screen.getByTestId(deleteId)).toBeTruthy();
  expect(screen.queryByTestId(exportId)).toBeNull();
  expect(screen.queryByTestId('recording-review-layout')).toBeNull();
  expect(restore).not.toHaveBeenCalled();
});
