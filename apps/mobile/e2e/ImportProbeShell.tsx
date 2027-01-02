import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
} from '../src/navigation/MeasuredNavigationSurface';

/** Supplies a bounded viewport to the standalone production ScrollView; diagnostics remain ordinary siblings. */
export function ImportProbeShell({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <MeasuredLocalLayout style={styles.root}>
      <MeasuredSurfaceContent style={styles.root}>
        {children}
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
