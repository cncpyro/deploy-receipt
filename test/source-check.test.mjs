import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareManifests, makeManifest, remoteManifest } from '../tools/source-check.mjs';
import { browserManifest } from '../web/github.js';

const path = 'gno.land/r/example/widget';
const tab = (...items) => new Map(items.map(([name, bytes]) => [name, Buffer.from(bytes)]));
const mod = ['gnomod.toml', 'module = "' + path + '"\ngno = "0.9"\n'];
const code = ['widget.gno', 'package widget\n'];

function fakeRPC(source, chain = 'onyx-1') {
  return async url => {
    if (url.pathname === '/status') {
      return Response.json({ result: {
        node_info: { network: chain }, sync_info: { catching_up: false },
      } });
    }
    assert.equal(url.searchParams.get('path'), '"vm/qfile"');
    const query = Buffer.from(url.searchParams.get('data').slice(2), 'hex').toString('utf8');
    const bytes = query === path
      ? Buffer.from([...source.keys()].join('\n'))
      : source.get(query.slice(path.length + 1));
    return Response.json({ result: { response: { ResponseBase: {
      Data: bytes?.toString('base64') ?? null,
      Error: bytes ? null : 'missing',
    } } } });
  };
}

test('the manifest is independent of file enumeration order', () => {
  assert.equal(makeManifest(tab(mod, code)).digest, makeManifest(tab(code, mod)).digest);
});

test('source names and each byte are bound to the digest', () => {
  const original = makeManifest(tab(mod, code));
  assert.notEqual(original.digest, makeManifest(tab(mod, ['other.gno', code[1]])).digest);
  assert.notEqual(original.digest, makeManifest(tab(mod, [code[0], code[1] + '\n'])).digest);
});

test('the browser and CLI hash the same byte sequence', async () => {
  const source = tab(mod, [code[0], code[1] + '// 雪\r\n']);
  assert.deepEqual(await browserManifest(source), makeManifest(source));
});

test('compares Onyx source and ignores chain-listed test fixtures', async () => {
  const local = makeManifest(tab(mod, code));
  const live = await remoteManifest(path, fakeRPC(tab(mod, code, ['z0_filetest.gno', 'package main'])));
  assert.deepEqual(compareManifests(local, live).differences, []);
  assert.equal(compareManifests(local, live).result, 'match');
});

test('identifies changed, missing and extra published source files', async () => {
  const local = makeManifest(tab(mod, code, ['local.gno', code[1]]));
  const live = await remoteManifest(path, fakeRPC(tab(mod, [code[0], code[1] + 'var x = 1\n'], ['remote.gno', code[1]])));
  assert.deepEqual(compareManifests(local, live).differences, [
    { name: 'local.gno', change: 'local only' },
    { name: 'remote.gno', change: 'on-chain only' },
    { name: 'widget.gno', change: 'different bytes' },
  ]);
  assert.equal(compareManifests(local, live).result, 'mismatch');
});

test('a different network cannot supply a successful comparison', async () => {
  await assert.rejects(remoteManifest(path, fakeRPC(tab(mod, code), 'gnoland-1')), /synchronized Onyx/);
});
