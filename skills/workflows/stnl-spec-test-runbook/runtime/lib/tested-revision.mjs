// Read the relevant Git metadata without giving the offline Runbook a process
// capability. Unsupported or ambiguous layouts fail closed.
import fs from 'node:fs/promises';
import path from 'node:path';
import { hasUntrustedGitAuthorityOverride, readOwnedFile } from '../execution-publication.mjs';

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const branch = /^refs\/heads\/[A-Za-z0-9._\/-]+$/u;
const missing = error => error.code === 'ENOENT';

async function readBounded(file, limit = 4096) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > limit
      || await fs.realpath(file) !== file) throw new Error('Unsafe Git metadata');
  const { bytes } = await readOwnedFile(file);
  if (bytes.length > limit) throw new Error('Git metadata exceeds its limit');
  return bytes.toString('utf8').trimEnd();
}

async function readOptional(file, limit) {
  try { return await readBounded(file, limit); }
  catch (error) { if (missing(error)) return null; throw error; }
}

export async function readTestedRevision(productRoot) {
  if (hasUntrustedGitAuthorityOverride(process.env)) return null;
  try {
    const marker = path.join(productRoot, '.git');
    const git = await fs.lstat(marker);
    let gitDir = marker;
    let common = marker;
    if (git.isFile() && !git.isSymbolicLink()) {
      const pointer = (await readBounded(marker)).match(/^gitdir: ([^\r\n]+)$/u)?.[1];
      if (!pointer) return null;
      gitDir = path.resolve(productRoot, pointer);
      // Accept linked worktrees only when Git's reciprocal pointer matches.
      if (path.resolve(gitDir, await readBounded(path.join(gitDir, 'gitdir'))) !== marker) return null;
      const commonPointer = await readBounded(path.join(gitDir, 'commondir'));
      if (!commonPointer || /[\r\n]/u.test(commonPointer)) return null;
      common = path.resolve(gitDir, commonPointer);
    } else if (!git.isDirectory() || git.isSymbolicLink()) {
      return null;
    }
    const head = await readBounded(path.join(gitDir, 'HEAD'));
    if (oid.test(head)) return head;
    const ref = head.match(/^ref: (.+)$/u)?.[1];
    if (!branch.test(ref) || ref.includes('..') || ref.split('/').some(part =>
      !part || part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock'))) return null;
    const loose = await readOptional(path.join(common, ref));
    if (loose !== null) return oid.test(loose) ? loose : null;
    const packed = await readOptional(path.join(common, 'packed-refs'), 32 * 1024 * 1024);
    if (packed === null) return null;
    const matches = packed.split(/\r?\n/u).map(line => line.split(' ')).filter(parts =>
      parts.length === 2 && parts[1] === ref && oid.test(parts[0]));
    return matches.length === 1 ? matches[0][0] : null;
  } catch {
    return null;
  }
}
