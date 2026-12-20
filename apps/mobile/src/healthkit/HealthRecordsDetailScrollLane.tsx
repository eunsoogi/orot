import { useCallback, useState, type ReactNode } from 'react';
import {
  View,
  type LayoutChangeEvent,
  type ScrollViewProps,
} from 'react-native';
import {
  useNavigationEdgeMenu,
  useNavigationEdgeVerticalScroll,
} from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { healthRecordsDetailStyles as styles } from './HealthRecordsDetailScreen.styles';
import { HealthRecordsLibraryScroll as HealthRecordsFloatingListHeader } from './HealthRecordsLibraryScroll';

/** Measures the stable panel, not the widened list. Interior panels keep their own scroll edge. */
export function HealthRecordsDetailScrollLane({
  children,
}: {
  readonly children: (layout: {
    readonly menu: ReturnType<typeof useNavigationEdgeMenu>;
    readonly edge: ReturnType<typeof useNavigationEdgeVerticalScroll>;
    readonly navigationInset: ReturnType<typeof useNavigationContentInset>;
    readonly scroll: Pick<ScrollViewProps, 'onScroll' | 'scrollEventThrottle'>;
  }) => ReactNode;
}) {
  const [ownerWidth, setOwnerWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    setOwnerWidth(nativeEvent.layout.width);
  }, []);
  const navigationInset = useNavigationContentInset();
  const trailingPadding =
    navigationInset.paddingRight ?? styles.container.paddingHorizontal;
  const edge = useNavigationEdgeVerticalScroll({ ownerWidth, trailingPadding });
  const menu = useNavigationEdgeMenu({
    ownerWidth,
    trailingGutter: trailingPadding,
  });

  return (
    <View
      onLayout={measure}
      style={styles.panelScroll}
      testID="health-records-detail-scroll-lane"
    >
      <HealthRecordsFloatingListHeader>
        {onScroll =>
          children({
            menu,
            edge,
            navigationInset,
            scroll: { onScroll, scrollEventThrottle: 16 },
          })
        }
      </HealthRecordsFloatingListHeader>
    </View>
  );
}
