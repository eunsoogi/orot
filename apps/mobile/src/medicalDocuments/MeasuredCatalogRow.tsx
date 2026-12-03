import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/** Wrapped titles can change row heights. Only admit thumbnails after measuring the row in grid coordinates. */
export function MeasuredCatalogRow({
  viewport,
  children,
}: {
  viewport: Readonly<{ y: number; height: number }>;
  children: (visible: boolean) => ReactNode;
}) {
  const [bounds, setBounds] = useState<{ y: number; height: number }>();
  return (
    <View
      style={styles.row}
      onLayout={({
        nativeEvent: {
          layout: { y, height },
        },
      }) => setBounds({ y, height })}
    >
      {children(
        !!bounds &&
          bounds.height > 0 &&
          bounds.y < viewport.y + viewport.height &&
          bounds.y + bounds.height > viewport.y,
      )}
    </View>
  );
}

const styles = StyleSheet.create({ row: { width: '100%' } });
