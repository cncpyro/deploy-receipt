import { hex, isSource, manifestInput, manifestNames, sourceFilename } from './core.js';

function part(value) {
  return /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
}

export async function readGitHubPackage(repo, commit, folder, fetcher = fetch) {
  const parts = repo.split('/');
  const directories = folder && folder !== '.' ? folder.split('/') : [];
  if (parts.length !== 2 || !parts.every(part) ||
      directories.some(value => !part(value)) || !/^[a-f0-9]{40}$/i.test(commit)) {
    throw new Error('Use owner/repository, a full Git commit SHA, and a relative source folder.');
  }
  const repository = parts.map(encodeURIComponent).join('/');
  const directory = directories.map(encodeURIComponent).join('/');
  const suffix = directory ? '/' + directory : '';
  const url = new URL('https://api.github.com/repos/' + repository + '/contents' + suffix);
  url.searchParams.set('ref', commit);
  const response = await fetcher(url, { signal: AbortSignal.timeout(12_000) });
  if (response.status === 403 || response.status === 429) {
    throw new Error('GitHub is limiting requests. Wait a moment or use the CLI in the README.');
  }
  if (!response.ok) throw new Error('GitHub could not open this commit and source folder (HTTP ' + response.status + ').');
  const items = await response.json();
  if (!Array.isArray(items) || items.length >= 1000) {
    throw new Error('Choose a GitHub source directory with fewer than 1,000 entries, or use the CLI.');
  }
  const selected = items.filter(item => typeof item.name === 'string' && isSource(item.name));
  if (selected.some(item => item.type !== 'file' || !sourceFilename.test(item.name)) ||
      new Set(selected.map(item => item.name)).size !== selected.length) {
    throw new Error('The source directory must contain regular, uniquely named source files.');
  }
  const files = new Map();
  for (const item of selected) {
    const raw = new URL('https://raw.githubusercontent.com/' + repository + '/' + commit + suffix + '/' + encodeURIComponent(item.name));
    const blob = await fetcher(raw, { signal: AbortSignal.timeout(12_000) });
    if (!blob.ok) throw new Error('GitHub could not return ' + item.name + ' (HTTP ' + blob.status + ').');
    files.set(item.name, new Uint8Array(await blob.arrayBuffer()));
  }
  return files;
}

async function sha256(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function browserManifest(sources) {
  const files = await Promise.all(manifestNames(sources).map(async name => ({
    name,
    sha256: await sha256(sources.get(name)),
  })));
  const digest = await sha256(new TextEncoder().encode(manifestInput(files)));
  return { digest, files };
}
