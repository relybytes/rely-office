// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Wall-clock limits in the tests. In jsdom and on a busy CI runner a frame budget is noise, so the
// tests check the structure (one commit, the objects in view only) and the time only on request:
// RELY_PERF_TESTS=1 npx vitest run.

/** Whether the wall-clock limits are checked. */
export const PERF_TESTS = process.env.RELY_PERF_TESTS === '1';

/** Expects `ms` under `limit` (a frame by default) when the wall-clock limits are checked. */
export function expectWithinFrame(ms: number, limit = 16): void {
  if (PERF_TESTS) expect(ms).toBeLessThan(limit);
}
