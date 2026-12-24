import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';

/** The title of the sheet, while its Close button floats over the source. */
export const PersonalSourceHeading = createContext<ReactNode>(null);

/** The one body of the sheet starts with the title, so both scroll together. */
export function usePersonalSourceHeading(ownsBody: boolean) {
  const heading = useContext(PersonalSourceHeading);
  return ownsBody && heading ? (
    <View style={styles.heading}>{heading}</View>
  ) : null;
}

const styles = StyleSheet.create({
  heading: {
    alignSelf: 'stretch',
    paddingTop: pageHeadingStyles.inset.paddingTop,
    paddingBottom: appSpacing.xs,
  },
});
