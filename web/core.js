const onyxNetwork = 'onyx-1';
const onyxEndpoint = 'https://rpc.onyx.testnets.gno.land';
const packagePattern = /^gno\.land\/[pr]\/[a-z0-9_]+(?:\/[a-z0-9_.-]+)+$/;
export const sourceFilename = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;

export function isSource(name) {
  return name === 'gnomod.toml' || name === 'gno.mod' ||
    (name.endsWith('.gno') && !name.endsWith('_test.gno') && !name.endsWith('_filetest.gno'));
}

export function manifestNames(sources) {
  const names = [...sources.keys()].sort();
  if (!names.some(name => name.endsWith('.gno'))) {
    throw new Error('The package has no deployable .gno source.');
  }
  return names;
}

export function manifestInput(files) {
  return 'deploy-receipt/gno-source/v1\n' + JSON.stringify(files);
}

async function getJSON(path, query, fetcher) {
  const url = new URL(path, onyxEndpoint);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await fetcher(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('Onyx RPC returned HTTP ' + response.status);
  const body = await response.json();
  if (body.error || !body.result) throw new Error('Onyx RPC returned an unsuccessful response.');
  return body.result;
}

export function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function qfile(path, fetcher) {
  const result = await getJSON('/abci_query', {
    path: JSON.stringify('vm/qfile'),
    data: '0x' + hex(new TextEncoder().encode(path)),
  }, fetcher);
  const query = result.response?.ResponseBase;
  if (!query || query.Error || typeof query.Data !== 'string') {
    throw new Error('Onyx did not return source for ' + path);
  }
  return Uint8Array.from(atob(query.Data), char => char.charCodeAt(0));
}

export async function readOnyxPackage(path, fetcher = fetch) {
  if (path.length > 256 || !packagePattern.test(path) || path.includes('..')) {
    throw new Error('Enter a Gno realm or package path, such as gno.land/r/author/package.');
  }
  const status = await getJSON('/status', {}, fetcher);
  if (status.node_info?.network !== onyxNetwork || status.sync_info?.catching_up !== false) {
    throw new Error('The RPC did not confirm a synchronized Onyx node.');
  }
  const listing = new TextDecoder().decode(await qfile(path, fetcher)).trim();
  const names = listing.split(/\r?\n/).filter(isSource);
  if (names.some(name => !sourceFilename.test(name)) || new Set(names).size !== names.length) {
    throw new Error('Onyx returned an invalid source file list.');
  }
  const files = new Map();
  for (const name of names) files.set(name, await qfile(path + '/' + name, fetcher));
  return { network: onyxNetwork, package: path, files };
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
