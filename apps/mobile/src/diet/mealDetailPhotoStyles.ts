import { StyleSheet } from 'react-native';
import { appRadii } from '../layout/appRadii';

export const mealDetailPhotoStyles = StyleSheet.create({
  section: { alignItems: 'flex-start', maxWidth: '100%' },
  pager: {
    borderRadius: appRadii.card,
    overflow: 'hidden',
    width: '100%',
  },
  photo: { width: '100%', height: '100%' },
});
