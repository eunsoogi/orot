const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(directory: string): string[];
  readFileSync(file: string, encoding: 'utf8'): string;
};
const path = require('node:path') as {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
  basename(file: string): string;
};
declare const __dirname: string;

/**
 * Source boundaries of the meal menu lookup that host tests cannot reach at runtime:
 * the native photo source reads only the clean stored copy, and diet code asks the
 * shared photo question instead of naming a provider.
 */
const dietDirectory = path.resolve(__dirname, '..');
const nativeSource = readFileSync(
  path.resolve(
    __dirname,
    '../../../ios/OrotMobile/MealMenuRecognitionPhotoModule.swift',
  ),
  'utf8',
);
const code = (text: string) =>
  text
    .split('\n')
    .filter(line => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
    .join('\n');

test('the native photo source re-encodes only the clean copy, never the stamped copy', () => {
  const body = code(nativeSource);
  expect(body).toContain('store.existingFileURL(id, .display)');
  expect(body).toContain(
    'ConversationPhotoNormalizer.normalize(pickerURL: clean)',
  );
  expect(body).not.toMatch(/stamp|thumbnail|\.thumb/iu);
});

test('meal lookup code never branches on a provider name', () => {
  const files = readdirSync(dietDirectory).filter(name =>
    /^mealMenu.*\.ts$/.test(name),
  );
  expect(files.length).toBeGreaterThanOrEqual(7);
  for (const name of files) {
    const body = code(readFileSync(path.join(dietDirectory, name), 'utf8'));
    expect({
      name,
      provider: /chatgpt|openai|chatGPTPlan|canDiscloseDirectPhoto/iu.test(
        body,
      ),
    }).toEqual({
      name,
      provider: false,
    });
  }
});

test('nothing between the search button and the model ends a request by the clock', () => {
  const timers = [
    ...readdirSync(dietDirectory)
      .filter(name =>
        /^(mealMenu|dietMenu|DietMenu|useDietMenu).*\.tsx?$/.test(name),
      )
      .map(name => path.join(dietDirectory, name)),
    ...[
      'aiFeatures/integration/conversationModelPhotoInput.ts',
      'aiFeatures/integration/photoModelSend.ts',
      'providers/apiKey/apiKeyHttp.ts',
      'providers/apiKey/nativeApiHttpStream.ts',
      'providers/apple/imageInput.ts',
    ].map(name => path.join(dietDirectory, '..', name)),
  ].flatMap(file =>
    [
      ...code(readFileSync(file, 'utf8')).matchAll(
        /\bset(?:Timeout|Interval)\(|AbortSignal\.(?:timeout|any)\(/g,
      ),
    ].map(() => path.basename(file)),
  );
  // The one timer left bounds the lookup of earlier meals on the device, after the answer.
  expect(timers).toEqual(['mealMenuRecognitionResult.ts']);
});

export {};
