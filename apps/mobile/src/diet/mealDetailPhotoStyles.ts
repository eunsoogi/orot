import { StyleSheet } from 'react-native';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

export const mealDetailPhotoStyles = StyleSheet.create({
  section: { gap: appSpacing.xs, alignItems: 'flex-start', maxWidth: '100%' },
  pager: {
    borderRadius: appRadii.card,
    overflow: 'hidden',
    width: '100%',
  },
  photo: { width: '100%', height: '100%' },
});
