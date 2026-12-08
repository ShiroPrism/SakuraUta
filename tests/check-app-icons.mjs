#!/usr/bin/env node
/**
 * Icon asset structure check.
 *
 * This intentionally reads the generated files without the Python toolchain so
 * packaging assets stay verifiable on a clean Node-only checkout.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'apps/desktop/build');
const ICONS = path.join(BUILD, 'icons');
const RENDERER_LOGO = path.join(ROOT, 'apps/desktop/src/renderer/assets/app-logo.svg');
const EXPECTED_ICO = [16, 24, 32, 48, 64, 128, 256];
const EXPECTED_ICNS = new Map([
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 48],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512]
]);

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readPng(input, { requireAlpha = true } = {}) {
  const data = Buffer.isBuffer(input) ? input : readFileSync(input);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert(data.subarray(0, 8).equals(signature), 'not a PNG file');

  let offset = 8;
  let header = null;
  const idat = [];
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      header = {
        width: chunk.readUInt32BE(0),
        height: chunk.readUInt32BE(4),
        bitDepth: chunk[8],
        colorType: chunk[9],
        compression: chunk[10],
        filter: chunk[11],
        interlace: chunk[12]
      };
    } else if (type === 'IDAT') {
      idat.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  assert(header, 'PNG has no IHDR');
  assert(header.bitDepth === 8, 'PNG must use 8-bit channels');
  if (requireAlpha) {
    assert(header.colorType === 6, 'PNG must be RGBA (color type 6)');
  }
  assert(header.compression === 0 && header.filter === 0 && header.interlace === 0, 'unsupported PNG mode');

  if (header.colorType !== 6) {
    return { ...header, pixels: null };
  }

  const raw = inflateSync(Buffer.concat(idat));
  const bytesPerPixel = 4;
  const stride = header.width * bytesPerPixel;
  assert(raw.length === (stride + 1) * header.height, 'unexpected PNG scanline length');

  const pixels = Buffer.alloc(stride * header.height);
  let sourceOffset = 0;
  for (let y = 0; y < header.height; y += 1) {
    const filterType = raw[sourceOffset];
    sourceOffset += 1;
    const current = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? current[x - bytesPerPixel] : 0;
      const up = previous ? previous[x] : 0;
      const upperLeft = previous && x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0;
      const value = raw[sourceOffset + x];
      if (filterType === 0) {
        current[x] = value;
      } else if (filterType === 1) {
        current[x] = (value + left) & 0xff;
      } else if (filterType === 2) {
        current[x] = (value + up) & 0xff;
      } else if (filterType === 3) {
        current[x] = (value + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        current[x] = (value + paeth(left, up, upperLeft)) & 0xff;
      } else {
        throw new Error(`unsupported PNG filter ${filterType}`);
      }
    }
    sourceOffset += stride;
  }

  return { ...header, pixels };
}

function paeth(left, up, upperLeft) {
  const estimate = left + up - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= upDistance && leftDistance <= upperLeftDistance) {
    return left;
  }
  return upDistance <= upperLeftDistance ? up : upperLeft;
}

function alphaAnalysis(png) {
  let left = png.width;
  let top = png.height;
  let right = -1;
  let bottom = -1;
  let ringPixels = 0;
  let whiteRingPixels = 0;

  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const offset = (y * png.width + x) * 4;
      const alpha = png.pixels[offset + 3];
      if (alpha > 8) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      if (alpha === 0) {
        continue;
      }

      const hasTransparentNeighbor =
        x === 0 ||
        y === 0 ||
        x === png.width - 1 ||
        y === png.height - 1 ||
        png.pixels[(y * png.width + x - 1) * 4 + 3] === 0 ||
        png.pixels[(y * png.width + x + 1) * 4 + 3] === 0 ||
        png.pixels[((y - 1) * png.width + x) * 4 + 3] === 0 ||
        png.pixels[((y + 1) * png.width + x) * 4 + 3] === 0;
      if (!hasTransparentNeighbor) {
        continue;
      }

      ringPixels += 1;
      const red = png.pixels[offset];
      const green = png.pixels[offset + 1];
      const blue = png.pixels[offset + 2];
      const maximum = Math.max(red, green, blue);
      const minimum = Math.min(red, green, blue);
      if (minimum > 230 && maximum - minimum < 24) {
        whiteRingPixels += 1;
      }
    }
  }

  return {
    bbox: right < 0 ? null : { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 },
    whiteFraction: ringPixels === 0 ? 1 : whiteRingPixels / ringPixels
  };
}

function parseIco(file) {
  const data = readFileSync(file);
  assert(data.readUInt16LE(0) === 0, 'ICO reserved field must be 0');
  assert(data.readUInt16LE(2) === 1, 'ICO type must be 1');
  const count = data.readUInt16LE(4);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 16;
    const width = data[offset] || 256;
    const height = data[offset + 1] || 256;
    const bits = data.readUInt16LE(offset + 6);
    const length = data.readUInt32LE(offset + 8);
    const payloadOffset = data.readUInt32LE(offset + 12);
    const payload = data.subarray(payloadOffset, payloadOffset + length);
    if (payload.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      const png = readPng(payload);
      assert(png.width === width && png.height === height, `ICO ${width}x${height} PNG mismatch`);
    } else {
      const bmpWidth = payload.readInt32LE(4);
      const bmpHeight = payload.readInt32LE(8);
      assert(bmpWidth === width && bmpHeight === height * 2, `ICO ${width}x${height} BMP mismatch`);
    }
    entries.push({ width, height, bits });
  }
  return entries;
}

function parseIcns(file) {
  const data = readFileSync(file);
  assert(data.toString('ascii', 0, 4) === 'icns', 'ICNS magic mismatch');
  assert(data.readUInt32BE(4) === data.length, 'ICNS length mismatch');
  const entries = [];
  let offset = 8;
  while (offset < data.length) {
    const type = data.toString('ascii', offset, offset + 4);
    const length = data.readUInt32BE(offset + 4);
    assert(length >= 8 && offset + length <= data.length, `invalid ICNS entry ${type}`);
    if (type !== 'TOC ') {
      entries.push({ type, payload: data.subarray(offset + 8, offset + length) });
    }
    offset += length;
  }
  return entries;
}

function main() {
  const svg = readFileSync(path.join(BUILD, 'icon.svg'), 'utf8');
  assert(/<svg\b/iu.test(svg), 'icon.svg has no svg root');
  assert(/viewBox="0 0 1024 1024"/u.test(svg), 'icon.svg viewBox must be 1024x1024');
  assert(!/<image\b/iu.test(svg), 'icon.svg must not embed a raster image');

  const master = readPng(path.join(BUILD, 'icon_master_1024.png'));
  assert(master.width === 1024 && master.height === 1024, 'master must be 1024x1024');
  const masterStats = alphaAnalysis(master);
  assert(masterStats.bbox, 'master is fully transparent');
  assert(
    Math.max(masterStats.bbox.width, masterStats.bbox.height) === 820,
    `master body long edge is ${Math.max(masterStats.bbox.width, masterStats.bbox.height)}, expected 820`
  );
  const margins = [
    masterStats.bbox.left,
    masterStats.bbox.top,
    1024 - masterStats.bbox.right - 1,
    1024 - masterStats.bbox.bottom - 1
  ];
  assert(Math.min(...margins) >= 90, `master safe margins are too small: ${margins.join(', ')}`);
  assert(masterStats.whiteFraction <= 0.12, `master edge haze is ${(masterStats.whiteFraction * 100).toFixed(1)}%`);

  for (const size of EXPECTED_ICO) {
    const png = readPng(path.join(ICONS, `icon_${size}.png`));
    assert(png.width === size && png.height === size, `icon_${size}.png has wrong dimensions`);
    const stats = alphaAnalysis(png);
    assert(stats.bbox, `icon_${size}.png is fully transparent`);
    assert(stats.whiteFraction <= 0.16, `icon_${size}.png edge haze is ${(stats.whiteFraction * 100).toFixed(1)}%`);
  }

  const ico = parseIco(path.join(BUILD, 'icon.ico'));
  assert(
    ico.map(({ width }) => width).join(',') === EXPECTED_ICO.join(','),
    'ICO layers do not match 16/24/32/48/64/128/256'
  );
  assert(
    ico.every(({ bits }) => bits === 32),
    'all ICO layers must be 32-bit'
  );

  const icns = parseIcns(path.join(BUILD, 'icon.icns'));
  const expectedTypes = [...EXPECTED_ICNS.keys()];
  assert(
    icns.map(({ type }) => type).join(',') === expectedTypes.join(','),
    'ICNS tree does not include every required representation'
  );
  for (const { type, payload } of icns) {
    const png = readPng(payload);
    const expected = EXPECTED_ICNS.get(type);
    assert(png.width === expected && png.height === expected, `ICNS ${type} has wrong dimensions`);
  }

  const linux = readPng(path.join(BUILD, 'icon.png'));
  assert(linux.width === 512 && linux.height === 512, 'icon.png must be 512x512');

  const darkIco = parseIco(path.join(BUILD, 'icon-dark.ico'));
  assert(
    darkIco.map(({ width }) => width).join(',') === EXPECTED_ICO.join(','),
    'dark ICO layers do not match 16/24/32/48/64/128/256'
  );
  assert(
    darkIco.every(({ bits }) => bits === 32),
    'all dark ICO layers must be 32-bit'
  );
  const darkPng = readPng(path.join(BUILD, 'icon-dark.png'));
  assert(darkPng.width === 512 && darkPng.height === 512, 'icon-dark.png must be 512x512');

  assert(existsSync(RENDERER_LOGO), 'renderer app-logo.svg is missing');
  const rendererSvg = readFileSync(RENDERER_LOGO, 'utf8');
  assert(/<svg\b/iu.test(rendererSvg), 'renderer app-logo.svg has no svg root');
  assert(/viewBox="0 0 1024 1024"/u.test(rendererSvg), 'renderer app-logo.svg viewBox must be 1024x1024');
  assert(!/<image\b/iu.test(rendererSvg), 'renderer app-logo.svg must not embed a raster image');

  const previewPath = path.join(ROOT, 'preview.png');
  let preview = null;
  if (existsSync(previewPath)) {
    preview = readPng(previewPath, { requireAlpha: false });
    assert(preview.width >= 1000 && preview.height >= 800, 'preview.png is too small');
  }

  console.log(
    `✓ icon.svg (${Math.round(svg.length / 1024)} KiB), master ${masterStats.bbox.width}x${masterStats.bbox.height}, ` +
      `edge haze ${(masterStats.whiteFraction * 100).toFixed(1)}%`
  );
  console.log(`✓ icon.ico ${ico.length} layers / icon.icns ${icns.length} entries / icon.png 512`);
  console.log(`✓ icon-dark.ico ${darkIco.length} layers / icon-dark.png 512`);
  console.log('✓ renderer app-logo.svg (native vector)');
  if (preview) {
    console.log(`✓ preview.png ${preview.width}x${preview.height}`);
  } else {
    console.warn('! preview.png missing (QA artifact; run `pnpm build:icons`)');
  }
}

try {
  main();
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
