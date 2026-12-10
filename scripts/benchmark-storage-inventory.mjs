import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const categories = ['runtime', 'work', 'preserved', 'unknown'];

export function isBenchmarkLock(name) {
  return name === '.lock' || name.endsWith('.lease');
}

function category(parts) {
  if (['evidence', 'launcher-logs', 'source-snapshots'].includes(parts[0])) return 'preserved';
  if (['bench', 'fixtures'].includes(parts[0]) || parts.join('/') === 'launcher-install.json') return 'runtime';
  if (parts[0] === 'temp' || (parts[0] === 'work' && parts[1] === 'campaigns')) return 'work';
  return 'unknown';
}

export function parseStorageArgs(args) {
  let campaign = null;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !json) json = true;
    else if (args[i] === '--id' && campaign === null && /^[a-z0-9][a-z0-9-]{0,95}$/.test(args[i + 1] ?? '')) campaign = args[++i];
    else throw Error('Usage: storage [--id CAMPAIGN] [--json]');
  }
  return {campaign, json};
}

export function inventoryBenchmarkStorage(repo, {campaign = null} = {}) {
  if (campaign !== null && (typeof campaign !== 'string' || !/^[a-z0-9][a-z0-9-]{0,95}$/.test(campaign))) {
    throw Error('invalid campaign identifier');
  }
  // Descriptor-relative O_NOFOLLOW traversal is available through Python on Mac and Linux,
  // unlike pathname-based Node traversal. Do not fall back to following paths.
  const helper = fileURLToPath(new URL('./benchmark-storage-scan.py', import.meta.url));
  const result = spawnSync('python3', ['-I', '-B', helper, path.resolve(repo), campaign ?? ''],
    {encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024});
  if (result.error?.code === 'ENOENT') throw Error('Benchmark storage inventory requires Python 3');
  if (result.error || result.status !== 0) throw Error('Benchmark storage inventory could not complete safely');
  return JSON.parse(result.stdout);
}

export function formatStorageInventory(report) {
  const names = {runtime: 'Installed runtime', work: 'Work/scratch', preserved: 'Preserved evidence/snapshots', unknown: 'Unknown'};
  return [
    `Benchmark storage (${report.campaign ?? 'all campaigns'}): ${report.scanStatus}`,
    ...categories.map(c => `${names[c]}: ${report.categories[c].observedBytes} observed logical bytes`),
    `Total: ${report.totalLogicalBytes ?? 'unknown'} logical bytes (${report.observedBytes} observed)`,
    `Ownership: ${report.ownership} (${report.ownershipMarkers} markers; no liveness verification)`,
    ...Object.entries(report.gaps).sort().map(([key, count]) => `Gap: ${key} (${count})`),
    'Read-only inventory. No cleanup authorized; logical size is not reclaimable space.',
  ].join('\n');
}
