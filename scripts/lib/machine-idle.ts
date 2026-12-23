// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - A dev script helper; no Effect runtime.
// Whether the machine is idle enough to judge a real-time golden (S7V-178). Real-time goldens
// measure presentation in Chromium, so CPU load from outside the test shows up as dropped frames.
import * as NodeOS from "node:os";

/**
 * Idle: at most this share of all cores' time was busy over one sample window. On a 14-core Mac,
 * multi-clip-gapless passed at 73-87% real load and with 28 CPU burners (S7V-178), so half the
 * machine free leaves a wide margin while other agents' background work stays allowed.
 */
export const IDLE_BUSY_SHARE = 0.5;
/** One sample of CPU use, in ms. */
export const IDLE_SAMPLE_MS = 5_000;
/** How long a run may wait for an idle machine, in all, before its real-time goldens fail. */
export const IDLE_WAIT_MS = 10 * 60_000;

type CpuTimes = NodeOS.CpuInfo["times"];

/** The share of all cores' time spent busy (not idle) between two `os.cpus()` readings. */
export function busyShare(
  before: ReadonlyArray<{ readonly times: CpuTimes }>,
  after: ReadonlyArray<{ readonly times: CpuTimes }>,
): number {
  let busy = 0;
  let total = 0;
  after.forEach((cpu, index) => {
    const start = before[index]?.times;
    if (start === undefined) return;
    const idle = cpu.times.idle - start.idle;
    const all =
      cpu.times.user -
      start.user +
      (cpu.times.nice - start.nice) +
      (cpu.times.sys - start.sys) +
      (cpu.times.irq - start.irq) +
      idle;
    busy += all - idle;
    total += all;
  });
  return total > 0 ? busy / total : 0;
}

/** Samples the machine's busy share over `ms` of real time. */
export async function sampleBusyShare(ms = IDLE_SAMPLE_MS): Promise<number> {
  const before = NodeOS.cpus();
  await new Promise((resolve) => setTimeout(resolve, ms));
  return busyShare(before, NodeOS.cpus());
}

export type IdleOutcome =
  | { readonly idle: true; readonly busy: number; readonly waitedMs: number }
  | { readonly idle: false; readonly busy: number; readonly waitedMs: number };

export interface IdleWait {
  /** One sample of the busy share; it takes real time, so it also paces the wait. */
  readonly sample: () => Promise<number>;
  readonly now: () => number;
  /** Stop sampling once `now()` reaches this; one sample is always taken. */
  readonly deadline: number;
  readonly threshold?: number;
  readonly onBusy?: (busy: number, waitedMs: number) => void;
}

/** Samples until one sample is at or under the threshold, or the deadline passes. */
export async function waitForIdle(wait: IdleWait): Promise<IdleOutcome> {
  const threshold = wait.threshold ?? IDLE_BUSY_SHARE;
  const started = wait.now();
  for (;;) {
    const busy = await wait.sample();
    const waitedMs = wait.now() - started;
    if (busy <= threshold) return { idle: true, busy, waitedMs };
    if (wait.now() >= wait.deadline) return { idle: false, busy, waitedMs };
    wait.onBusy?.(busy, waitedMs);
  }
}

export const percent = (share: number) => `${Math.round(share * 100)}%`;
