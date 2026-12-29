import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setupQr } from '../web/qr.ts';

const jsQR: typeof import('jsqr').default = createRequire(import.meta.url)('jsqr');

test('QR encodes only the public connection URL', () => {
  for (const origin of ['https://sync.example.com', 'https://accounts.example.com:8443', 'http://127.0.0.1:3030']) {
    const qr = setupQr(origin + '/settings?email=ignored#ignored');
    const size = qr.width * 6;
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let i = 0; i < size * size; i++) {
      if (qr.dark(Math.floor((i % size) / 6), Math.floor(i / size / 6))) pixels.fill(0, 4*i, 4*i+3);
    }
    assert.equal(jsQR(pixels, size, size)?.data, origin + '/connect');
    assert.equal(qr.link, origin + '/connect');
  }
});
