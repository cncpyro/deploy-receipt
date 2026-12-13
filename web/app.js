import { compareManifests, readPackage, readReceiptStatus } from './core.js';
import { browserManifest, readGitHubPackage } from './github.js';

const realm = 'gno.land/r/g1mmrkm3vyuc7j8s7nnd70t0pntdqd3dlpzqc3qq/deploy_receipt';
const receiptURL = 'https://onyx.testnets.gno.land' + realm.slice('gno.land'.length) + ':receipt/';
const samples = {
  canonical: {
    label: 'published snapshot',
    commit: 'd7894d7378ad288c420d81b3a32e1ff28f1cd48a',
    receipt: 1,
  },
  before: {
    label: 'pre-deployment snapshot',
    commit: '733db20230ab8e7269f53ad0ce51fa3d1eb3ebcb',
    receipt: 2,
  },
};

const byId = id => document.getElementById(id);
const choices = document.querySelectorAll('[data-sample]');
const state = byId('state');
const result = byId('result');
const retry = byId('retry');
let activeRequest;

function showState(status, title, detail) {
  state.dataset.state = status;
  byId('state-title').textContent = title;
  byId('state-detail').textContent = detail;
}

function linesFrom(bytes) {
  if (!bytes) return [];
  const text = new TextDecoder().decode(bytes);
  const lines = text.replaceAll('\r', '␍').split('\n');
  if (lines.at(-1) === '') lines.pop();
  else lines.push('⟨No newline at end of file⟩');
  return lines;
}

function changedLines(git, onyx) {
  let prefix = 0;
  while (prefix < Math.min(git.length, onyx.length) && git[prefix] === onyx[prefix]) prefix++;
  let gitEnd = git.length;
  let onyxEnd = onyx.length;
  while (gitEnd > prefix && onyxEnd > prefix && git[gitEnd - 1] === onyx[onyxEnd - 1]) {
    gitEnd--;
    onyxEnd--;
  }
  return { prefix, gitEnd, onyxEnd };
}

function renderExcerpt(container, lines, start, end, sign) {
  const excerpt = lines.slice(Math.max(0, start - 2), Math.min(end + 2, start + 18));
  const elements = excerpt.map((line, offset) => {
    const index = Math.max(0, start - 2) + offset;
    const span = document.createElement('span');
    const changed = index >= start && index < end;
    if (changed) span.className = sign === '+' ? 'added' : 'removed';
    span.textContent = (changed ? sign + ' ' : '  ') + line.slice(0, 300) + (line.length > 300 ? '…' : '');
    return span;
  });
  container.replaceChildren(...elements);
  if (!lines.length) container.textContent = 'File absent';
  else if (end > start + 18) container.append(document.createTextNode('… more changed lines'));
}

function renderFiles(local, published, differences) {
  const names = [...new Set([...local.keys(), ...published.keys()])].sort();
  const changes = new Map(differences.map(change => [change.name, change.change]));
  byId('file-rows').replaceChildren(...names.map(name => {
    const row = document.createElement('tr');
    const file = document.createElement('th');
    file.scope = 'row';
    file.textContent = name;
    const status = document.createElement('td');
    status.textContent = {
      'on-chain only': 'On-chain only',
      'local only': 'Git only',
      'different bytes': 'Different bytes',
    }[changes.get(name)] ?? 'Identical';
    status.dataset.changed = String(changes.has(name));
    row.append(file, status);
    return row;
  }));

  byId('diff').hidden = differences.length === 0;
  const first = differences[0];
  if (!first) return;
  byId('diff-name').textContent = first.name;
  const git = linesFrom(local.get(first.name));
  const onyx = linesFrom(published.get(first.name));
  const { prefix, gitEnd, onyxEnd } = changedLines(git, onyx);
  renderExcerpt(byId('git-lines'), git, prefix, gitEnd, '−');
  renderExcerpt(byId('onyx-lines'), onyx, prefix, onyxEnd, '+');
}

async function verify(input, selected) {
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  for (const choice of choices) {
    choice.setAttribute('aria-pressed', String(choice.dataset.sample === selected));
  }
  result.hidden = true;
  retry.hidden = true;
  byId('active-network').textContent = input.network === 'mainnet' ? 'Gno.land mainnet' : 'Onyx testnet';
  showState('loading', 'Checking the ' + input.label, 'Reading the Git commit and deployed package.');

  const read = (url, options) => fetch(url, {
    ...options,
    signal: AbortSignal.any([controller.signal, options.signal]),
  });
  try {
    const [git, deployed, reviewStatus] = await Promise.all([
      readGitHubPackage(input.repo, input.commit, input.folder, read),
      readPackage(input.package, read, input.network),
      input.receipt ? readReceiptStatus(input.package, input.receipt, read).catch(() => 'unavailable') : null,
    ]);
    const [local, published] = await Promise.all([browserManifest(git), browserManifest(deployed.files)]);
    if (controller.signal.aborted) return;
    const comparison = compareManifests(local, { ...published, network: deployed.network, package: deployed.package });
    const count = comparison.differences.length;
    showState(
      comparison.result,
      count ? 'Source differs' : 'Source matches',
      count
        ? count + (count === 1 ? ' file differs' : ' files differ') + ' between Git and ' + deployed.label + '.'
        : 'All ' + local.files.length + ' source files are byte-for-byte identical.',
    );

    byId('source-link').href = 'https://github.com/' + input.repo + '/commit/' + input.commit;
    const receipt = byId('receipt-link');
    receipt.hidden = !input.receipt;
    if (input.receipt) receipt.href = receiptURL + input.receipt;
    const review = byId('review');
    review.hidden = !reviewStatus;
    review.dataset.status = reviewStatus ?? '';
    review.textContent = {
      match: 'Signed on Onyx. The reviewer recorded a match.',
      mismatch: 'Signed on Onyx. The reviewer recorded a mismatch.',
      pending: 'This Onyx receipt is awaiting a reviewer signature.',
      unavailable: 'The reviewer status could not be read from Onyx.',
    }[reviewStatus] ?? '';
    byId('git-digest').textContent = comparison.localDigest;
    byId('onyx-digest').textContent = comparison.onChainDigest;
    renderFiles(git, deployed.files, comparison.differences);
    result.hidden = false;
  } catch (error) {
    if (controller.signal.aborted) return;
    controller.abort();
    showState('error', 'Comparison unavailable',
      error.name === 'TimeoutError' ? 'The source endpoint took too long to respond.' : error.message);
    retry.onclick = () => verify(input, selected);
    retry.hidden = false;
  }
}

function openSample(key) {
  verify({ ...samples[key], repo: 'cncpyro/deploy-receipt', folder: 'realm', package: realm }, key);
}

for (const choice of choices) choice.addEventListener('click', () => openSample(choice.dataset.sample));
byId('custom').addEventListener('submit', event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  verify({
    label: 'selected release',
    network: form.get('network'),
    repo: form.get('repo').trim(),
    commit: form.get('commit').trim(),
    folder: form.get('folder').trim(),
    package: form.get('package').trim(),
  });
});
openSample('canonical');
