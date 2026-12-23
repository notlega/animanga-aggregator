import { createRateLimitedFetch, ensureOk } from "@crawl/libs/http";
import { describe, expect, it, vi } from "vitest";

function makeHarness() {
  const clock = { value: 0 };
  const sleeps: number[] = [];

  const sleep = (ms: number): Promise<void> => {
    clock.value += ms;
    sleeps.push(ms);

    return Promise.resolve();
  };

  return { clock, sleeps, sleep };
}

describe("createRateLimitedFetch", () => {
  it("paces requests to intervalMs", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    await fetch("https://api.example.com");
    await fetch("https://api.example.com");

    // second call waited one full interval
    expect(sleeps).toContain(2100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries on 429 honouring Retry-After", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    let calls = 0;

    const fetchMock = vi.fn(async () => {
      calls += 1;

      if (calls === 1) {
        return new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "3" },
        });
      }

      return new Response("ok", { status: 200 });
    });

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(3000);
  });

  it("gives up after maxRetries and returns the 429", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    const fetchMock = vi.fn(
      async () =>
        new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "1" },
        }),
    );

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      maxRetries: 1,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(1000);
  });

  it("backs off on 429 without Retry-After using the fallback", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    let calls = 0;

    const fetchMock = vi.fn(async () => {
      calls += 1;

      if (calls <= 2) {
        return new Response("blocked", { status: 429 });
      }

      return new Response("ok", { status: 200 });
    });

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toContain(30_000);
    expect(sleeps).toContain(60_000);
  });

  it("retries 5xx with the fallback backoff", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    let calls = 0;

    const fetchMock = vi.fn(async () => {
      calls += 1;

      if (calls === 1) {
        return new Response("bad gateway", { status: 502 });
      }

      return new Response("ok", { status: 200 });
    });

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(30_000);
  });

  it("returns the 5xx once retries run out", async () => {
    const { clock, sleep } = makeHarness();
    const fetchMock = vi.fn(
      async () => new Response("bad gateway", { status: 502 }),
    );

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      maxRetries: 1,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries network failures with the fallback backoff", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    let calls = 0;

    const fetchMock = vi.fn(async () => {
      calls += 1;

      if (calls === 1) {
        throw new TypeError("fetch failed");
      }

      return new Response("ok", { status: 200 });
    });

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    const response = await fetch("https://api.example.com");

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(30_000);
  });

  it("rethrows network failures once retries run out", async () => {
    const { clock, sleep } = makeHarness();
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      maxRetries: 1,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    await expect(fetch("https://api.example.com")).rejects.toThrow(
      "fetch failed",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("buckets five requests over at least four intervals", async () => {
    const { clock, sleeps, sleep } = makeHarness();
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));

    const fetch = createRateLimitedFetch({
      intervalMs: 2100,
      now: () => clock.value,
      sleep,
      fetchImpl: fetchMock,
    });

    for (let i = 0; i < 5; i += 1) {
      await fetch("https://api.example.com");
    }

    // first call goes through unpaced, four waits of one interval minimum
    const intervalWaits = sleeps.filter((ms) => ms === 2100).length;

    expect(intervalWaits).toBeGreaterThanOrEqual(4);
  });
});

describe("ensureOk", () => {
  it("collapses whitespace in body excerpts", async () => {
    const response = new Response("<html>\n<body>\n  blocked\n</body>", {
      status: 429,
    });

    await expect(ensureOk(response)).rejects.toThrow(
      /HTTP 429 error - <html> <body> blocked <\/body>/,
    );
  });

  it("passes 2xx through", async () => {
    const response = new Response("ok", { status: 200 });

    await expect(ensureOk(response)).resolves.toBe(response);
  });

  it("throws with status and body excerpt on non-2xx", async () => {
    const response = new Response("gateway exploded", { status: 502 });

    await expect(ensureOk(response)).rejects.toThrow(/HTTP 502/);
    await expect(
      ensureOk(new Response("gateway exploded", { status: 502 })),
    ).rejects.toThrow(/gateway exploded/);
  });
});
