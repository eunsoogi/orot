import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';

declare const require: (specifier: string) => unknown;
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { relative, resolve } = require('node:path') as {
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

const source = resolve(__dirname, '../..');

// `toolsFor` builds the stock reads that every model tool list starts from.
// It stays `failing` until the old Health Record Summary generation is
// removed; no module is exempt here.
test.failing(
  'every module that assembles the stock reads asks the shared builder',
  () => {
    const outside = maintainedSourceFiles(source)
      .filter(file => !relative(source, file).includes('testSupport'))
      .filter(file => {
        const code = readFileSync(file, 'utf8');
        return (
          /(?<!function )\btoolsFor\(/u.test(code) &&
          !code.includes('offerConversationTools(')
        );
      })
      .map(file => relative(source, file));
    expect(outside).toEqual([]);
  },
);
