import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const endpoint = 'https://rpc.onyx.testnets.gno.land';
const network = 'onyx-1';
const packagePath = /^gno\.land\/[pr]\/[a-z0-9_]+(?:\/[a-z0-9_.-]+)+$/;
const filename = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;

function isSource(name) {
  return name === 'gnomod.toml' || name === 'gno.mod' ||
    (name.endsWith('.gno') && !name.endsWith('_test.gno') && !name.endsWith('_filetest.gno'));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function makeManifest(sources) {
  if (![...sources.keys()].some(name => name.endsWith('.gno'))) {
    throw new Error('The package has no deployable .gno source.');
  }
  const files = [...sources.keys()].sort().map(name => ({
    name,
    sha256: sha256(sources.get(name)),
  }));
  const digest = sha256('deploy-receipt/gno-source/v1\n' + JSON.stringify(files));
  return { digest, files };
}

export async function localManifest(directory) {
  const files = new Map();
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (!isSource(item.name)) continue;
    if (!filename.test(item.name) || !item.isFile()) {
      throw new Error('Expected a regular source file named ' + item.name);
    }
    files.set(item.name, await readFile(join(directory, item.name)));
  }
  return makeManifest(files);
}

async function getJSON(path, query, fetcher) {
  const url = new URL(path, endpoint);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await fetcher(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('Onyx RPC returned HTTP ' + response.status);
  const body = await response.json();
  if (body.error || !body.result) throw new Error('Onyx RPC returned an unsuccessful response.');
  return body.result;
}

async function qfile(path, fetcher) {
  const result = await getJSON('/abci_query', {
    path: JSON.stringify('vm/qfile'),
    data: '0x' + Buffer.from(path).toString('hex'),
  }, fetcher);
  const query = result.response?.ResponseBase;
  if (!query || query.Error || typeof query.Data !== 'string') {
    throw new Error('Onyx did not return source for ' + path);
  }
  return Buffer.from(query.Data, 'base64');
}

export async function remoteManifest(path, fetcher = fetch) {
  if (path.length > 256 || !packagePath.test(path) || path.includes('..')) {
    throw new Error('Enter a Gno realm or package path, such as gno.land/r/author/package.');
  }
  const status = await getJSON('/status', {}, fetcher);
  if (status.node_info?.network !== network || status.sync_info?.catching_up !== false) {
    throw new Error('The RPC did not confirm a synchronized Onyx node.');
  }
  const listing = (await qfile(path, fetcher)).toString('utf8').trim();
  const names = listing.split(/\r?\n/).filter(isSource);
  if (names.some(name => !filename.test(name)) || new Set(names).size !== names.length) {
    throw new Error('Onyx returned an invalid source file list.');
  }
  const files = new Map();
  for (const name of names) files.set(name, await qfile(path + '/' + name, fetcher));
  return { network, package: path, ...makeManifest(files) };
}

export function compareManifests(local, published) {
  const localFiles = new Map(local.files.map(file => [file.name, file.sha256]));
  const liveFiles = new Map(published.files.map(file => [file.name, file.sha256]));
  const allNames = [...new Set([...localFiles.keys(), ...liveFiles.keys()])].sort();
  const differences = [];
  for (const name of allNames) {
    if (!localFiles.has(name)) differences.push({ name, change: 'on-chain only' });
    else if (!liveFiles.has(name)) differences.push({ name, change: 'local only' });
    else if (localFiles.get(name) !== liveFiles.get(name)) differences.push({ name, change: 'different bytes' });
  }
  return {
    result: local.digest === published.digest ? 'match' : 'mismatch',
    network: published.network,
    package: published.package,
    localDigest: local.digest,
    onChainDigest: published.digest,
    differences,
  };
}

async function main(args) {
  const [command, target, directory] = args;
  if (command === 'digest' && args.length === 2) {
    console.log(JSON.stringify(await localManifest(target), null, 2));
    return;
  }
  if (command === 'compare' && args.length === 3) {
    const local = await localManifest(directory);
    const compared = compareManifests(local, await remoteManifest(target));
    console.log(JSON.stringify(compared, null, 2));
    if (compared.result === 'mismatch') process.exitCode = 1;
    return;
  }
  console.error('Usage: node tools/source-check.mjs digest <package-directory>');
  console.error('       node tools/source-check.mjs compare <gno.land-package-path> <package-directory>');
  process.exitCode = 2;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
