import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artworkUrl } from '../src/utils/artwork.js';

test('Apple cards and rows use smaller variants, leaving original and unrelated links intact', () => {
  for (const ext of ['jpg','png']) {
    const base = 'https://is1-ssl.mzstatic.com/image/thumb/abc/';
    const original = base + '600x600bb.' + ext;
    for (const size of [100,300,600]) assert.equal(artworkUrl(original,size), base + size + 'x' + size + 'bb.' + ext);
    for (const url of [original+'?sig=x', '/api/releases/abc/cover', original.replace('mzstatic.com','example.org')]) {
      assert.equal(artworkUrl(url,100),url);
    }
  }
});
