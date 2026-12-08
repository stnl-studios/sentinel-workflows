import {writeSync} from 'node:fs';
import {isMainThread} from 'node:worker_threads';

// Forks and workers can inherit --import, but they do not own the runner's fd 3.
if (isMainThread && String(process.ppid) === process.env.STNL_TEST_RUNNER_PID) {
  process.on('exit', () => {
    // Node sets this before lifecycle exit, not on an ordinary EventEmitter call.
    if (process._exiting !== true) return;
    try { writeSync(3,'SENTINEL_NODE_EXIT\n'); } catch { /* observer must not alter test exit */ }
  });
}
