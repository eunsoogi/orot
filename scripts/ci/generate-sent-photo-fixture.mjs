import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function photo(color) {
  const side = 256;
  const border = 32;
  const stride = 1 + side * 3;
  const pixels = Buffer.alloc(side * stride);
  // The dark border exposes zoom and the center identifies the image.
  for (let y = 0; y < side; y += 1) {
    const start = y * stride + 1;
    pixels.fill(20, start, start + side * 3);
    if (y >= border && y < side - border) {
      pixels.fill(color, start + border * 3, start + (side - border) * 3);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(side);
  header.writeUInt32BE(side, 4);
  header[8] = 8; // Bits per channel.
  header[9] = 2; // RGB without alpha.
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const [output, variant, extra] = process.argv.slice(2);
if (
  !output ||
  extra ||
  (variant !== undefined && !['--include-blue', '--diet-day'].includes(variant))
) {
  throw new Error(
    'Usage: node scripts/ci/generate-sent-photo-fixture.mjs <existing output directory> [--include-blue|--diet-day]',
  );
}
const colors = [['red', [220, 32, 32]]];
if (variant) colors.push(['blue', [32, 32, 220]]);
if (variant === '--diet-day') colors.push(['green', [32, 220, 32]], ['yellow', [220, 220, 32]]);
for (const [name, color] of colors) {
  writeFileSync(join(output, `synthetic-sent-${name}.png`), photo(Buffer.from(color)), {
    flag: 'wx',
  });
}
