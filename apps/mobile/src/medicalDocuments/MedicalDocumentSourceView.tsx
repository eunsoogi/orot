import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationOcclusion } from '../navigation/useNavigationContentInset';
import { MedicalDocumentLibraryGrid } from './MedicalDocumentLibraryGrid';
import {
  MedicalDocumentLibraryHeader,
  MedicalDocumentLibraryScrollingMaterial,
  medicalDocumentLibraryInitialTitleHeight,
  medicalDocumentLibraryTitleGap,
} from './MedicalDocumentLibraryHeader';
import type { MedicalDocumentThumbnailScope } from './medicalDocumentThumbnailOwnership';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export { MedicalDocumentSourceView } from './MedicalDocumentSourceDetail';

interface MedicalDocumentSourceLibraryProps {
  readonly heading?: string;
  readonly footer?: ReactNode;
  readonly documents: readonly MedicalDocumentSourceRecord[];
  readonly loading: boolean;
  readonly openingSource?: boolean;
  readonly interactionDisabled?: boolean;
  readonly thumbnailScope?: MedicalDocumentThumbnailScope;
  readonly message: string | null;
  readonly onOpenDocument: (sourceId: string) => void;
  readonly onDeleteDocument?: (document: MedicalDocumentSourceRecord) => void;
}

/** One scroll owner for the protected catalog and its accessible reading layout. */
export function MedicalDocumentSourceLibrary({
  heading,
  footer,
  documents,
  loading,
  openingSource,
  interactionDisabled = false,
  thumbnailScope,
  message,
  onOpenDocument,
  onDeleteDocument,
}: MedicalDocumentSourceLibraryProps) {
  const [headerHeight, setHeaderHeight] = useState(
    medicalDocumentLibraryInitialTitleHeight,
  );
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [scrollY] = useState(() => new Animated.Value(0));
  const lastGoodOffset = useRef(0);
  const restoringPosition = useRef(false);
  const viewportHeight = useRef(0);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const windowSize = `${windowWidth}:${windowHeight}`;
  const [viewport, setViewport] = useState({
    height: 0,
    y: 0,
    windowSize: '',
  });
  const { scrollContentInsets } = useNavigationOcclusion();
  const hasRows = !loading && documents.length > 0;
  // A wrapped accessibility heading scrolls with its rows so revealing a later
  // document cannot move the first title underneath the heading.
  const scrollsWithRows = useWindowDimensions().fontScale >= 2;
  const contentTop = headerHeight + medicalDocumentLibraryTitleGap;
  const contentPaddingTop = scrollsWithRows ? 0 : contentTop;
  // Measure the stable library host, not the widened scroll view.
  const [ownerWidth, setOwnerWidth] = useState(0);
  const indicatorTop = scrollsWithRows ? 0 : headerHeight;
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth,
    indicatorTop,
    indicatorBottom: scrollContentInsets.bottom,
  });
  useLayoutEffect(() => {
    if (!hasRows) restoringPosition.current = true;
  }, [hasRows]);
  const header = (
    <MedicalDocumentLibraryHeader
      title={heading ?? t('medicalDocument.source.libraryTitle')}
      onHeight={setHeaderHeight}
      scrollsWithRows={scrollsWithRows}
    />
  );
  return (
    <View
      style={styles.library}
      onLayout={event => setOwnerWidth(event.nativeEvent.layout.width)}
      testID="medical-document-source-library"
    >
      {scrollsWithRows ? (
        <MedicalDocumentLibraryScrollingMaterial
          height={headerHeight}
          scrollY={scrollY}
        />
      ) : null}
      <Animated.ScrollView
        ref={scroll}
        style={[styles.scroll, edge.scrollViewStyle]}
        testID="medical-document-library-scroll"
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        scrollIndicatorInsets={{
          top: indicatorTop,
          bottom: scrollContentInsets.bottom,
        }}
        {...edge.indicatorProps}
        contentContainerStyle={{
          paddingTop: contentPaddingTop,
          paddingBottom: scrollContentInsets.bottom + appSpacing.md,
          ...edge.contentStyle,
        }}
        onLayout={({ nativeEvent }) => {
          const height = nativeEvent.layout.height;
          if (!Number.isFinite(height) || height <= 0) return;
          viewportHeight.current = height;
          setViewport(value =>
            value.height === height && value.windowSize === windowSize
              ? value
              : { ...value, height, windowSize },
          );
        }}
        // The native offset moves the scrolling heading's material with it.
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          {
            useNativeDriver: true,
            listener: ({
              nativeEvent,
            }: NativeSyntheticEvent<NativeScrollEvent>) => {
              // A protected row set can temporarily disappear while a detail owns the
              // stack. Do not let the empty scroll range replace the last admitted position.
              if (!hasRows) restoringPosition.current = true;
              else if (!restoringPosition.current) {
                const y = Math.max(0, nativeEvent.contentOffset.y);
                if (!Number.isFinite(y)) return;
                lastGoodOffset.current = y;
                setViewport(value => (value.y === y ? value : { ...value, y }));
              }
            },
          },
        )}
        onContentSizeChange={(_width, height) => {
          if (!hasRows) {
            restoringPosition.current = true;
          } else if (restoringPosition.current) {
            restoringPosition.current = false;
            const y = Math.max(
              0,
              Math.min(lastGoodOffset.current, height - viewportHeight.current),
            );
            setViewport(value => ({ ...value, y }));
            if (y > 0) scroll.current?.scrollTo({ y, animated: false });
          }
        }}
        scrollEventThrottle={16}
      >
        {scrollsWithRows && header}
        {loading ? (
          <Text style={styles.status} testID="medical-document-source-loading">
            {t('medicalDocument.source.loading')}
          </Text>
        ) : documents.length === 0 && !message ? (
          <Text
            style={styles.status}
            testID="medical-document-source-empty-list"
          >
            {t('medicalDocument.source.emptyList')}
          </Text>
        ) : hasRows ? (
          <MedicalDocumentLibraryGrid
            documents={documents}
            disabled={openingSource || interactionDisabled}
            thumbnailScope={
              // The grid can reflow before the scroll view measures its new height.
              // Old bounds cannot admit thumbnails.
              !restoringPosition.current && viewport.windowSize === windowSize
                ? thumbnailScope
                : undefined
            }
            viewport={{ height: viewport.height, y: viewport.y - contentTop }}
            onOpenDocument={onOpenDocument}
            onDeleteDocument={onDeleteDocument}
          />
        ) : null}
        {openingSource ? (
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {t('medicalDocument.source.opening')}
          </Text>
        ) : null}
        {message ? (
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {message}
          </Text>
        ) : null}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </Animated.ScrollView>
      {!scrollsWithRows && header}
    </View>
  );
}

const styles = StyleSheet.create({
  library: { flex: 1, minHeight: 0, minWidth: 0 },
  scroll: { flex: 1 },
  status: {
    padding: appSpacing.lg,
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  footer: { paddingHorizontal: appSpacing.lg },
});
