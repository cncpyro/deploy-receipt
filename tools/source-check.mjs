import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareManifests, isSource, manifestInput, manifestNames, readOnyxPackage, sourceFilename } from '../web/core.js';

export { compareManifests };

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function makeManifest(sources) {
  const files = manifestNames(sources).map(name => ({
    name,
    sha256: sha256(sources.get(name)),
  }));
  return { digest: sha256(manifestInput(files)), files };
}

export async function localManifest(directory) {
  const files = new Map();
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (!isSource(item.name)) continue;
    if (!sourceFilename.test(item.name) || !item.isFile()) {
      throw new Error('Expected a regular source file named ' + item.name);
    }
    files.set(item.name, await readFile(join(directory, item.name)));
  }
  return makeManifest(files);
}

export async function remoteManifest(path, fetcher = fetch) {
  const { network, package: packageName, files } = await readOnyxPackage(path, fetcher);
  return { network, package: packageName, ...makeManifest(files) };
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
