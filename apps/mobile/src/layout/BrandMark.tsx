import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { appColors } from './appColors';

/** Decorative app mark shared by the startup screen and Welcome onboarding.
 * It carries no text and stays hidden from accessibility. */
export function BrandMark({
  size,
  testID,
}: {
  readonly size: number;
  readonly testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: size * 0.28 },
      ]}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* The open ring and pale satellite reproduce the app icon's silhouette. */}
      <Svg width="72%" height="72%" viewBox="0 0 1024 1024">
        <Path
          // eslint-disable-next-line orot-design/no-raw-color-literals -- Fixed app icon silhouette; the decorative mark is hidden from accessibility and must match the icon in both appearances.
          fill="#ffffff"
          d="M732 196C552 108 338 160 225 300C100 454 130 688 295 810C455 930 679 902 811 748C913 629 914 465 826 349C784 294 738 312 746 359C752 400 721 430 678 442C663 446 663 458 678 473C735 530 712 629 650 686C572 757 442 747 367 674C288 597 285 470 354 388C438 286 585 249 705 287C758 312 772 243 732 196Z"
        />
        <Circle
          cx="669"
          cy="358"
          r="56"
          // eslint-disable-next-line orot-design/no-raw-color-literals -- Fixed app icon satellite color; decorative and hidden from accessibility.
          fill="#b6e4fc"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.primary,
    flexShrink: 0,
  },
});
