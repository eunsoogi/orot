/** Narrow Node host I/O used only by generated-photo SQLite tests.
 * Keep mobile's TypeScript ambient declarations independent of Node.
 */
export const photoFixtureFiles = require('node:fs') as {
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(
    path: string,
    value: string | Uint8Array,
    options?: { flag: 'wx'; mode: number },
  ): void;
  unlinkSync(path: string): void;
  existsSync(path: string): boolean;
};

export function photoFixtureBytes(encoded: string): Uint8Array {
  const { Buffer } = require('node:buffer') as {
    Buffer: { from(value: string, encoding: 'base64'): Uint8Array };
  };
  return Buffer.from(encoded, 'base64');
}
