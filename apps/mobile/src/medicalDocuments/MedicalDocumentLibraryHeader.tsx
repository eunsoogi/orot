import { useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { TitleBlurSurface } from '../layout/TitleBlurSurface';

// Match the shared native title's initial 24pt inset and 42pt line box.
export const medicalDocumentLibraryInitialTitleHeight = 66;
export const medicalDocumentLibraryTitleGap = 12;
// Feather into the first row, not into layout: the initial grid inset stays 12pt.
const materialFirstRowExtension = 40;
const medicalDocumentLibraryMaterialReach =
  medicalDocumentLibraryTitleGap + materialFirstRowExtension;
const materialProps = {
  materialFrameTestID: 'medical-document-header-material-frame',
  materialTestID: 'medical-document-header-material',
  initialHeight: medicalDocumentLibraryInitialTitleHeight,
  reach: medicalDocumentLibraryMaterialReach,
  solidBottomInset: materialFirstRowExtension,
};

/** One touch-transparent material behind the catalog heading. The sharp
 * heading is a sibling, and the navigation rail stays above the route.
 * A heading that scrolls with its rows draws no material of its own: the
 * clipping scroll view would cut it at the content column, so
 * `MedicalDocumentLibraryScrollingMaterial` draws it outside the scroll. */
export function MedicalDocumentLibraryHeader({
  title,
  onHeight,
  scrollsWithRows,
}: {
  readonly title: string;
  readonly scrollsWithRows: boolean;
  readonly onHeight: (height: number) => void;
}) {
  const heading = (
    <View pointerEvents="none" style={pageHeadingStyles.inset}>
      <PageHeading>{title}</PageHeading>
    </View>
  );
  if (scrollsWithRows)
    return (
      <View
        onLayout={({ nativeEvent: { layout } }) => {
          if (Number.isFinite(layout.height) && layout.height > 0)
            onHeight(layout.height);
        }}
        style={styles.flowHeader}
        pointerEvents="box-none"
        testID="medical-document-library-header"
      >
        {heading}
      </View>
    );
  return (
    <TitleBlurSurface
      style={styles.header}
      testID="medical-document-library-header"
      onHeight={onHeight}
      {...materialProps}
    >
      {heading}
    </TitleBlurSurface>
  );
}

/** The scrolling heading's material, outside the scroll view's clip. Its
 * static host sits behind the scroll view at the heading's resting place;
 * only the material follows the heading with the native scroll offset. */
export function MedicalDocumentLibraryScrollingMaterial({
  height,
  scrollY,
}: {
  readonly height: number;
  readonly scrollY: Animated.Value;
}) {
  const [translateY] = useState(() => Animated.multiply(scrollY, -1));
  return (
    <TitleBlurSurface
      style={[styles.scrollingMaterial, { height }]}
      testID="medical-document-scrolling-material"
      materialTranslateY={translateY}
      {...materialProps}
    >
      {null}
    </TitleBlurSurface>
  );
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  // Behind the scroll view, so the heading and rows stay above it.
  scrollingMaterial: { position: 'absolute', top: 0, left: 0, right: 0 },
  flowHeader: {
    position: 'relative',
    marginBottom: medicalDocumentLibraryTitleGap,
  },
});
