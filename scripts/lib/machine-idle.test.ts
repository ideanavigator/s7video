// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { busyShare, IDLE_BUSY_SHARE, waitForIdle } from "./machine-idle.ts";

const cpu = (busy: number, idle: number) => ({
  times: { user: busy, nice: 0, sys: 0, idle, irq: 0 },
});

/** A wait whose samples come from `shares`; each sample advances the fake clock by 5 s. */
const fakeWait = (shares: ReadonlyArray<number>, budgetMs: number) => {
  let clock = 0;
  let index = 0;
  const busyLog: number[] = [];
  return {
    busyLog,
    sampled: () => index,
    wait: {
      sample: async () => {
        clock += 5_000;
        return shares[Math.min(index++, shares.length - 1)]!;
      },
      now: () => clock,
      deadline: budgetMs,
      onBusy: (busy: number) => busyLog.push(busy),
    },
  };
};

describe("machine-idle (S7V-178)", () => {
  it("reads the busy share of all cores between two os.cpus() readings", () => {
    const before = [cpu(100, 900), cpu(0, 1000)];
    // Core 0: 300 busy of 400; core 1: 100 busy of 400.
    expect(busyShare(before, [cpu(400, 1000), cpu(100, 1300)])).toBe(0.5);
    expect(busyShare(before, before)).toBe(0);
  });

  it("returns at once on an idle machine", async () => {
    const fake = fakeWait([0.1], 60_000);
    expect(await waitForIdle(fake.wait)).toEqual({ idle: true, busy: 0.1, waitedMs: 5_000 });
    expect(fake.busyLog).toEqual([]);
  });

  it("waits through busy samples until one is at or under the threshold", async () => {
    const fake = fakeWait([0.9, 0.6, IDLE_BUSY_SHARE], 60_000);
    expect(await waitForIdle(fake.wait)).toEqual({
      idle: true,
      busy: IDLE_BUSY_SHARE,
      waitedMs: 15_000,
    });
    expect(fake.busyLog).toEqual([0.9, 0.6]);
  });

  it("gives up as not idle once the deadline passes, with the last busy share", async () => {
    const fake = fakeWait([0.9], 20_000);
    expect(await waitForIdle(fake.wait)).toEqual({ idle: false, busy: 0.9, waitedMs: 20_000 });
    expect(fake.sampled()).toBe(4);
  });

  it("samples once with no budget left", async () => {
    const busy = fakeWait([0.7], 0);
    expect((await waitForIdle(busy.wait)).idle).toBe(false);
    expect(busy.sampled()).toBe(1);
    expect((await waitForIdle(fakeWait([0.2], 0).wait)).idle).toBe(true);
  });
});
