import { useOwnedModalCompactClose } from '../layout/MeasuredModalRail';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
} from '../navigation/navigationRootLayout';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentRef,
} from 'react';
import type { View } from 'react-native';
import { navigationText } from '../i18n/navigation';
import { ModalShortRailCloseEscape } from '../layout/ModalShortRailCloseEscape';
import {
  useMeasuredModalShortCloseContent,
  type ModalShortExternalBody,
} from '../layout/useMeasuredModalShortCloseContent';

export function useDietEditorDismissal({
  glass,
  hidden,
  rail,
  preserving,
  back,
  close,
  disabled,
  id,
}: {
  glass: boolean;
  hidden?: boolean;
  rail?: DietFoodSearchRail;
  preserving: boolean;
  back: boolean;
  close: () => void;
  disabled?: boolean;
  id: string;
}) {
  const enabled = glass && !hidden;
  const compact = useOwnedModalCompactClose(
    rail,
    enabled && !rail,
    close,
    preserving,
    disabled,
    true,
  );
  const railCanClose =
    rail &&
    fitsNavigationRailSegment(
      rail.height,
      rail.top,
      rail.bottom,
      NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
    );
  const escape = useDietEditorShortClose(
    enabled && !railCanClose && !compact.show && !disabled,
    id,
    back,
    close,
    disabled,
  );
  return { compact, escape };
}

function useDietEditorShortClose(
  enabled: boolean,
  testID: string,
  back: boolean,
  close: () => void,
  disabled?: boolean,
) {
  const heading = useRef<ComponentRef<typeof View>>(null);
  const body = useRef<ModalShortExternalBody | null>(null);
  // The whole centered lane includes the visible form and its real scroll clip.
  const content = useMemo(() => ({ heading, body }), []);
  const { root, clearance, replaceBody, invalidate } =
    useMeasuredModalShortCloseContent(enabled, testID, content);
  const bindLane = useCallback(
    (host: ComponentRef<typeof View> | null) => {
      heading.current = host;
      body.current = host ? { kind: 'inline', host } : null;
      replaceBody();
    },
    [replaceBody],
  );
  const active = useRef<(() => void) | null>(null);
  const accessibilityEscape = () => {
    if (active.current === accessibilityEscape) close();
  };
  useLayoutEffect(() => {
    active.current = disabled ? null : accessibilityEscape;
    return () => {
      active.current = null;
    };
  });
  const label = back ? navigationText.back : navigationText.close;
  return {
    root,
    bindLane,
    accessibilityEscape,
    invalidate,
    action: clearance ? (
      <ModalShortRailCloseEscape
        action={{
          id: testID,
          testID,
          label: label.label,
          accessibilityLabel: label.accessibilityLabel,
          systemImageName: back ? 'chevron.backward' : 'xmark',
        }}
        onClose={close}
        testID={testID + '-short-safe-slot'}
        contentClearance={clearance}
      />
    ) : null,
  };
}
