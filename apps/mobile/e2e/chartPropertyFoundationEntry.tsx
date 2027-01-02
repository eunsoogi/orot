import { useState } from 'react';
import { AppRegistry, Button, StyleSheet, Text, View } from 'react-native';
import { name } from '../app.json';
import { ChartRangeRenderer } from '../src/ui/charts/ChartRangeRenderer';
import { chartRangeGeometry } from '../src/ui/charts/chartRangeGeometry';
import type { ChartSeries } from '../src/ui/charts/types';

const width = 160;
const height = 130;
const fontSize = 11;
const series: readonly ChartSeries[] = [
  {
    id: 'heartRate',
    label: '심박수',
    style: 'primary',
    unit: 'count/min',
    points: [
      {
        x: '2035-01-01',
        value: 70,
        source: 'synthetic',
        range: { minimum: 60, maximum: 100, samples: 3 },
      },
    ],
  },
];

/** Exercises real app-owned range marks and actual touch after prop changes. */
function ChartPropertyFixture() {
  const [changed, setChanged] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [hits, setHits] = useState(0);
  const [selected, setSelected] = useState('없음');
  const offset = changed ? { x: 80, y: 40 } : { x: 0, y: 0 };
  const mark = chartRangeGeometry(series, width, height, 'day', 5.2 * fontSize)
    ?.marks[0];
  if (!mark) throw new Error('Synthetic range mark is missing');
  const top = Math.max(0, mark.high - 12);
  const hitHeight = Math.min(height, Math.max(32, mark.low - mark.high + 18));
  const hitX = Math.max(0, mark.x - 10) + 10 + offset.x;
  const hitY = top + hitHeight / 2 + offset.y;
  return (
    <View style={styles.root}>
      <Text>{`상태: ${changed ? '변경' : '기본'} / 적중: ${hits}`}</Text>
      <Text>{`선택: ${selected}`}</Text>
      <Text testID="chart-property-target">{`${hitX},${hitY}`}</Text>
      <Button title="변경 및 복원" onPress={() => setChanged(!changed)} />
      <Button title="다시 생성" onPress={() => setGeneration(generation + 1)} />
      <View
        style={styles.canvas}
        collapsable={false}
        testID="chart-property-foundation"
      >
        <View
          key={generation}
          style={[
            changed ? styles.changed : styles.normal,
            { transform: [{ translateX: offset.x }, { translateY: offset.y }] },
          ]}
        >
          <ChartRangeRenderer
            series={series}
            axis="day"
            width={width}
            height={height}
            color="#1b6fcf"
            contrast="#ffffff"
            labels="#202020"
            guideColor="#888888"
            fontSize={fontSize}
            offsetY={0}
            heartRateBpm
            onSelect={value => {
              if (value) {
                setHits(current => current + 1);
                setSelected(value.x);
              }
            }}
          />
        </View>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 70, backgroundColor: 'white' },
  canvas: { width: 320, height: 240 },
  changed: { opacity: 0.5 },
  normal: { opacity: 1 },
});
AppRegistry.registerComponent(name, () => ChartPropertyFixture);
