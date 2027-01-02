import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../apps/mobile/package.json', import.meta.url));

export function includeCoreCodegenMetadata(config) {
  if (Object.hasOwn(config.dependencies, 'react-native')) return config;

  // React Native is not an autolinked native dependency. Its own package
  // metadata is still needed by Codegen to register its eager modules.
  return {
    ...config,
    dependencies: {
      ...config.dependencies,
      'react-native': {
        name: 'react-native',
        root: config.reactNativePath,
        platforms: {},
      },
    },
  };
}

async function readCliConfig() {
  const cliPackagePath = require.resolve('@react-native-community/cli/package.json');
  const cli = require(cliPackagePath).bin['rnc-cli'];
  const child = spawn(process.execPath, [join(dirname(cliPackagePath), cli), 'config'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const chunks = [];
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status) => {
      if (status === 0) resolve();
      else reject(new Error(`React Native CLI config failed: ${status}`));
    });
  });
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(JSON.stringify(includeCoreCodegenMetadata(await readCliConfig())));
}
