import type { NativePlanPageEntry } from '../chatGPTPlanPageDispatch';

declare const __dirname: string;
const { createHash } = require('node:crypto') as {
  createHash(name: string): {
    update(value: string): { digest(encoding: 'hex'): string };
  };
};
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { resolve } = require('node:path') as {
  resolve(...parts: string[]): string;
};

/** Catch stock task changes at the normal route before the native closed
 * scaffold rejects the generated pages after deployment. */
export function assertNativeStockPlanWire(wire: NativePlanPageEntry['wire']) {
  const swift = readFileSync(
    resolve(
      __dirname,
      '../../../ios/OrotMobile/SelectedEncounterPageWire.swift',
    ),
    'utf8',
  );
  const header = wire.instruction.split(
    '\nResearch planning capacity for this response: ',
  )[0]!;
  const sha = (message: string) =>
    createHash('sha256').update(message).digest('hex');
  expect(swift).toContain(`let instructionDigest = "${sha(header)}"`);
  expect(swift).toContain(`let schemaDigest = "${sha(wire.schema)}"`);
  if (wire.policy)
    expect(swift).toContain(
      `${wire.tools ? 'policy' : 'closingPolicy'}Digest = "${sha(wire.policy)}"`,
    );
  if (wire.tools) {
    for (const definition of JSON.parse(wire.tools))
      expect(swift).toContain(sha(definition));
  }
}
