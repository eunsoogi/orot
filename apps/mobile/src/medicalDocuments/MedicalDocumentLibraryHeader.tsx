import { StyleSheet, View } from 'react-native';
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
  return (
    <TitleBlurSurface
      style={scrollsWithRows ? styles.flowHeader : styles.header}
      testID="medical-document-library-header"
      materialFrameTestID="medical-document-header-material-frame"
      materialTestID="medical-document-header-material"
      initialHeight={medicalDocumentLibraryInitialTitleHeight}
      reach={medicalDocumentLibraryMaterialReach}
      solidBottomInset={materialFirstRowExtension}
      onHeight={onHeight}
    >
      <View pointerEvents="none" style={pageHeadingStyles.inset}>
        <PageHeading>{title}</PageHeading>
      </View>
    </TitleBlurSurface>
  );
}

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  flowHeader: {
    position: 'relative',
    marginBottom: medicalDocumentLibraryTitleGap,
  },
});
