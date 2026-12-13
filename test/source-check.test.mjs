import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareManifests, makeManifest, remoteManifest } from '../tools/source-check.mjs';
import { readReceiptStatus } from '../web/core.js';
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

test('reads a mainnet package from the mainnet endpoint and checks its chain ID', async () => {
  const mainnet = fakeRPC(tab(mod, code), 'gnoland-1');
  const live = await remoteManifest(path, url => {
    assert.equal(url.hostname, 'rpc.gno.land');
    return mainnet(url);
  }, 'mainnet');
  assert.equal(live.network, 'gnoland-1');
  assert.equal(live.digest, makeManifest(tab(mod, code)).digest);
  await assert.rejects(remoteManifest(path, fakeRPC(tab(mod, code)), 'mainnet'), /synchronized Gno.land mainnet/);
});

test('reads a signed receipt status from Onyx and rejects unexpected values', async () => {
  const reply = value => url => {
    assert.ok(['rpc.onyx.testnets.gno.land','rpc.latest.testnets.gno.land'].includes(url.hostname));
    if (url.pathname === '/status') return fakeRPC(tab())(url);
    assert.equal(url.searchParams.get('path'), '"vm/qeval"');
    assert.equal(Buffer.from(url.searchParams.get('data').slice(2), 'hex').toString(), path + '.Status(2)');
    return Response.json({ result: { response: { ResponseBase: { Data: Buffer.from(value).toString('base64') } } } });
  };
  assert.equal(await readReceiptStatus(path, 2, reply('("mismatch" string)')), 'mismatch');
  await assert.rejects(readReceiptStatus(path, 2, reply('("unknown" string)')), /unrecognized receipt status/);
});

test('uses the public Onyx mirror if the primary RPC times out', async () => {
  const serving = fakeRPC(tab(mod, code));
  const recorded = [];
  const live = await remoteManifest(path, url => {
    recorded.push(url.hostname);
    if (url.hostname === 'rpc.onyx.testnets.gno.land') throw new DOMException('Timeout', 'TimeoutError');
    return serving(url);
  });
  assert.equal(recorded[0], 'rpc.onyx.testnets.gno.land');
  assert.equal(recorded[1], 'rpc.latest.testnets.gno.land');
  assert.equal(live.network, 'onyx-1');
});
