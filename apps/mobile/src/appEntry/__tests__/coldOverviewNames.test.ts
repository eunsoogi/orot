export {};

declare const __dirname: string;
const fs = require('node:fs') as {
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as {
  join(...parts: string[]): string;
};

const mobile = join(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(join(mobile, file), 'utf8');
const swift = (file: string) => read(`ios/OrotMobile/${file}.swift`);
const strings = (text: string) =>
  [...text.matchAll(/["']([^"']+)["']/gu)].map(match => match[1]!).sort();
const part = (text: string, pattern: RegExp) => pattern.exec(text)![1]!;

test('JavaScript and the native record accept the same closed names', () => {
  const names = read('src/appEntry/coldOverviewTraceNames.ts');
  const native = swift('ColdOverviewTrace');
  for (const [type, list] of [
    ['Lane', 'lanes'],
    ['Stage', 'stages'],
    ['Outcome', 'outcomes'],
  ] as const)
    expect(
      strings(part(native, new RegExp(`${list}: Set<String> = \\[([^\\]]+)`))),
    ).toEqual(
      strings(part(names, new RegExp(`type ColdOverview${type} =([^;]+);`))),
    );
});

test('every widget of At a Glance is found by an identifier that the screen still uses', () => {
  const { overviewWidgetChoices } = jest.requireActual<
    typeof import('../../routes/overview/overviewMetricIds')
  >('../../routes/overview/overviewMetricIds');
  const roots = [
    ...swift('ColdOverviewWidgets').matchAll(/"(overview-[\w-]+)": \.\w+,/gu),
  ].map(match => match[1]!);
  const tiles = overviewWidgetChoices.map(
    choice => `overview-metric-tile-${choice}`,
  );
  // A widget that a person can add must also be in the native list.
  expect(roots.filter(root => root.includes('-metric-tile-')).sort()).toEqual(
    tiles.sort(),
  );
  const screens = [
    'src/routes/OverviewRoute.tsx',
    'src/routes/OverviewNextVisitCard.tsx',
    'src/routes/overview/OverviewCompactChanges.tsx',
    'src/routes/overview/OverviewRetainedDailyWidget.tsx',
    'src/routes/overview/OverviewVisitQuestionsSection.tsx',
    'src/routes/overview/OverviewMetricTiles.tsx',
    'src/routes/overview/OverviewAnalysisSection.tsx',
    'src/routes/overview/OverviewReadingSkeleton.tsx',
    'src/appEntry/StartupLoadingScreen.tsx',
    'src/appEntry/StartupOverviewCanonicalEntry.tsx',
  ]
    .map(read)
    .join('\n');
  for (const identifier of [
    ...roots.filter(root => !root.includes('-metric-tile-')),
    'overview-metric-tile-',
    'overview-widget-skeleton-',
    'overview-screen',
    'startup-surface',
    'startup-retained-scene',
  ])
    expect(screens).toContain(identifier);
});

test('the chart library still has the drawing properties that the record compares', () => {
  const library = join(mobile, 'node_modules/react-native-svg/apple');
  const sources = fs
    .readdirSync(library, { recursive: true })
    .filter(file => /\.(?:h|mm)$/u.test(file))
    .map(file => fs.readFileSync(join(library, file), 'utf8'))
    .join('\n');
  const native = swift('ColdOverviewWidgets');
  const compared = strings(part(native, /static let chart = \[([^\]]+)\]/u));
  for (const name of [...compared, 'content', 'value'])
    expect({
      name,
      found: new RegExp(`@property[^;]*[ *]${name};`, 'u').test(sources),
    }).toEqual({ name, found: true });
  // A brush keeps its color and a path its text without a property.
  expect(sources).toMatch(/RNSVGSolidColorBrush \{\s*RNSVGColor \*_color;/u);
  expect(sources).toMatch(/RNSVGPathParser \{[^}]*NSString \*s;/u);
});
