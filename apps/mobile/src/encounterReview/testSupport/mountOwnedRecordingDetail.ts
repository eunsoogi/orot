import { render } from '@testing-library/react-native';
import { createElement, useLayoutEffect } from 'react';
import {
  SettingsConsentReadServicesContext,
  type SettingsConsentReadServices,
} from '../../agent/execution/SettingsConsentReadServices';
import {
  RecordingSelectionProvider,
  useRecordingSelection,
  type RecordingSelection,
} from '../../recording/RecordingSelectionContext';
import type { RecordingReviewRoute } from '../../routes/RecordingReviewRoute';

const owner = { isCurrent: () => true, subscribe: () => () => {} };

/** Mount the stock route with an explicit selection and isolated consent storage. */
export function mountOwnedRecordingDetail(
  Route: typeof RecordingReviewRoute,
  value: RecordingSelection,
  services: SettingsConsentReadServices,
) {
  function SelectedDetail() {
    const { select } = useRecordingSelection();
    useLayoutEffect(() => select(value), [select]);
    const props = { routeOwner: owner };
    return createElement<typeof props>(Route, props);
  }
  return render(
    createElement(
      SettingsConsentReadServicesContext.Provider,
      { value: services },
      createElement(RecordingSelectionProvider, {
        children: createElement(SelectedDetail),
      }),
    ),
  );
}
