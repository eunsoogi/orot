import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  I18nManager,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { NativeGlassBackdrop } from '../layout/NativeGlassBackdrop';
import {
  useNavigationContentFrame,
  type NavigationContentFrame,
} from '../navigation/navigationContentFrame';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';

/** Only a measured content owner may lend the passive header the outer window gutters. */
function materialBleed(
  frame: NavigationContentFrame | null,
  header: NavigationGeometryRect | undefined,
) {
  if (!frame || !header) return undefined;
  const {
    viewportFrame: viewport,
    windowFrame: window,
    availableContentFrame: content,
  } = frame;
  const left = Math.max(viewport.x, window.x);
  const right = Math.min(viewport.x + viewport.width, window.x + window.width);
  const top = Math.max(viewport.y, window.y);
  const bottom = Math.min(
    viewport.y + viewport.height,
    window.y + window.height,
  );
  if (
    ![
      left,
      right,
      top,
      bottom,
      header.x,
      header.y,
      header.width,
      header.height,
    ].every(Number.isFinite) ||
    header.width <= 0 ||
    header.height <= 0 ||
    header.x < left - 1 ||
    header.x + header.width > right + 1 ||
    header.y < top - 1 ||
    header.y + header.height > bottom + 1 ||
    header.x < content.x - 1 ||
    header.x + header.width > content.x + content.width + 1 ||
    Math.abs(header.y - content.y) > 1
  )
    return undefined;
  const bleedLeft = Math.min(0, left - header.x);
  const bleedRight = Math.min(0, header.x + header.width - right);
  return {
    start: I18nManager.isRTL ? bleedRight : bleedLeft,
    end: I18nManager.isRTL ? bleedLeft : bleedRight,
    top: Math.min(0, top - header.y),
  };
}

// Match the shared native title's initial 24pt inset and 42pt line box.
export const medicalDocumentLibraryInitialTitleHeight = 66;
export const medicalDocumentLibraryTitleGap = 12;
// Feather into the first row, not into layout: the initial grid inset stays 12pt.
const materialFirstRowExtension = 40;
const medicalDocumentLibraryMaterialReach =
  medicalDocumentLibraryTitleGap + materialFirstRowExtension;

/** One touch-transparent material behind the catalog heading. The sharp
 * heading is a sibling, and the navigation rail stays above the route. */
export function MedicalDocumentLibraryHeader({
  title,
  onHeight,
  scrollsWithRows,
}: {
  readonly title: string;
  readonly scrollsWithRows: boolean;
  readonly onHeight: (height: number) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const frame = useNavigationContentFrame();
  const [local, setLocal] = useState<{ width: number; height: number }>();
  const [proof, setProof] = useState<{
    frame: NavigationContentFrame;
    header: NavigationGeometryRect;
  }>();
  const measure = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    )
      return;
    onHeight(height);
    setLocal(previous =>
      previous?.width === width && previous.height === height
        ? previous
        : { width, height },
    );
  };
  const lane = frame?.availableContentFrame;
  const fillsLane = local && lane && Math.abs(local.width - lane.width) <= 1;
  useEffect(() => {
    // A divided usable region can be narrower than the shared content frame.
    // Its actual window position, never a guessed right rail width, owns bleed.
    if (!frame || !local || fillsLane) return;
    let current = true;
    ref.current?.measureInWindow((x, y, width, height) => {
      if (
        current &&
        Math.abs(width - local.width) <= 1 &&
        Math.abs(height - local.height) <= 1
      )
        setProof({ frame, header: { x, y, width, height } });
    });
    return () => {
      current = false;
    };
  }, [frame, local, fillsLane]);
  const header = fillsLane
    ? { x: lane.x, y: lane.y, ...local }
    : proof?.frame === frame &&
        proof?.header.width === local?.width &&
        proof?.header.height === local?.height
      ? proof?.header
      : undefined;
  const bleed = materialBleed(frame, header);
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={scrollsWithRows ? styles.flowHeader : styles.header}
      pointerEvents="box-none"
      testID="medical-document-library-header"
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.material, bleed]}
        testID="medical-document-header-material-frame"
      >
        <NativeGlassBackdrop
          taperedMaterialHeight={
            (local?.height ?? medicalDocumentLibraryInitialTitleHeight) +
            medicalDocumentLibraryMaterialReach
          }
          solidTaperBottomInset={materialFirstRowExtension}
          testID="medical-document-header-material"
        />
      </View>
      <View pointerEvents="none" style={pageHeadingStyles.inset}>
        <PageHeading>{title}</PageHeading>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  flowHeader: {
    position: 'relative',
    marginBottom: medicalDocumentLibraryTitleGap,
  },
  material: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    bottom: -medicalDocumentLibraryMaterialReach,
  },
});
