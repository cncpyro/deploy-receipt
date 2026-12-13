const networks = new Map([
  ['onyx', {
    id: 'onyx-1',
    label: 'Onyx testnet',
    endpoints: ['https://rpc.onyx.testnets.gno.land', 'https://rpc.latest.testnets.gno.land'],
  }],
  ['mainnet', { id: 'gnoland-1', label: 'Gno.land mainnet', endpoints: ['https://rpc.gno.land'] }],
]);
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

function getNetwork(name) {
  const network = networks.get(name);
  if (!network) throw new Error('Choose the onyx or mainnet network.');
  return network;
}

async function getJSON(network, path, query, fetcher) {
  const url = new URL(path, network.rpc);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await fetcher(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(network.label + ' RPC returned HTTP ' + response.status);
  const body = await response.json();
  if (body.error || !body.result) throw new Error(network.label + ' RPC returned an unsuccessful response.');
  return body.result;
}

async function withNetwork(name, fetcher, read) {
  const network = getNetwork(name);
  let failure;
  for (const rpc of network.endpoints) {
    const endpoint = { ...network, rpc };
    try {
      const status = await getJSON(endpoint, '/status', {}, fetcher);
      if (status.node_info?.network !== network.id || status.sync_info?.catching_up !== false) {
        throw new Error('The RPC did not confirm a synchronized ' + network.label + ' node.');
      }
      return await read(endpoint);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      failure = error;
    }
  }
  throw failure;
}

export function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function queryVM(network, method, input, fetcher) {
  const result = await getJSON(network, '/abci_query', {
    path: JSON.stringify(method),
    data: '0x' + hex(new TextEncoder().encode(input)),
  }, fetcher);
  const query = result.response?.ResponseBase;
  if (!query || query.Error || typeof query.Data !== 'string') {
    throw new Error(network.label + ' did not return data for this request.');
  }
  return Uint8Array.from(atob(query.Data), char => char.charCodeAt(0));
}

export async function readPackage(path, fetcher = fetch, networkName = 'onyx') {
  if (path.length > 256 || !packagePattern.test(path) || path.includes('..')) {
    throw new Error('Enter a Gno realm or package path, such as gno.land/r/author/package.');
  }
  return withNetwork(networkName, fetcher, async network => {
    const listing = new TextDecoder().decode(await queryVM(network, 'vm/qfile', path, fetcher)).trim();
    const names = listing.split(/\r?\n/).filter(isSource);
    if (names.some(name => !sourceFilename.test(name)) || new Set(names).size !== names.length) {
      throw new Error(network.label + ' returned an invalid source file list.');
    }
    const files = new Map();
    for (const name of names) {
      files.set(name, await queryVM(network, 'vm/qfile', path + '/' + name, fetcher));
    }
    return { network: network.id, label: network.label, package: path, files };
  });
}

export async function readReceiptStatus(path, id, fetcher = fetch) {
  if (path.length > 256 || !packagePattern.test(path) || path.includes('..') || !Number.isSafeInteger(id) || id < 1) {
    throw new Error('Invalid Onyx receipt.');
  }
  const bytes = await withNetwork('onyx', fetcher, network => queryVM(network, 'vm/qeval', path + '.Status(' + id + ')', fetcher));
  const status = new TextDecoder().decode(bytes).trim().match(/^\("(pending|match|mismatch)" string\)$/);
  if (!status) throw new Error('Onyx returned an unrecognized receipt status.');
  return status[1];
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
