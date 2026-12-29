import type { Scan, ScanStore } from './store.js';

type Lane = 'pending' | 'review' | 'economics';

export function reconciliationWorker(
  store: ScanStore,
  execution: (scan: Scan) => Promise<unknown>,
  economics: (id: string) => Promise<unknown>,
  feesPaused: () => boolean,
) {
  const running = new Map<Lane, Promise<void>>();
  let stopping = false;

  async function processBatch(lane: Lane) {
    const queue = lane === 'pending' ? store.pendingExecution() : store.batch(lane);
    async function consume() {
      while (!stopping && queue.length) {
        if (lane === 'economics' && feesPaused()) return;
        const scan = queue.shift()!;
        try {
          if (lane === 'economics') await economics(scan.id);
          else await execution(scan);
        } catch {
          console.warn('Reconciliation deferred', lane, scan.id);
        }
        if (lane !== 'pending' && !(lane === 'economics' && feesPaused())) {
          store.reschedule(scan, lane);
        }
      }
    }
    // Wait for every consumer even if a database write fails in one of them.
    const results = await Promise.allSettled(Array.from({length: Math.min(queue.length, 3)}, consume));
    if (results.some(result => result.status === 'rejected')) throw Error('Retry persistence failed');
  }

  function tick() {
    if (stopping) return;
    for (const lane of ['pending', 'review', 'economics'] as const) {
      if (running.has(lane) || (lane === 'economics' && feesPaused())) continue;
      const work = processBatch(lane)
        .catch(() => console.error('Reconciliation cycle failed', lane))
        .finally(() => running.delete(lane));
      running.set(lane, work);
    }
    return Promise.all(running.values());
  }

  return {
    tick,
    stop() {
      stopping = true;
      return Promise.allSettled(running.values());
    },
  };
}
