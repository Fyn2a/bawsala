import assert from "node:assert/strict";
import { it } from "node:test";

import { fetchWithRetry, HttpError, USER_AGENT } from "./http";
import { createFakeNetwork } from "./test-helpers";

const URL_WITH_KEY = "https://api.test/works?api_key=secret";

it("sends the User-Agent and returns the body", async () => {
  let headers: HeadersInit | undefined;
  const response = await fetchWithRetry("https://api.test/", {
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      headers = init?.headers;
      return new Response('{"ok":true}');
    }) as typeof fetch,
  });
  assert.equal(new Headers(headers).get("user-agent"), USER_AGENT);
  assert.deepEqual(await response.json(), { ok: true });
});

it("retries 5xx and network errors with exponential backoff", async () => {
  const network = createFakeNetwork((_url, index) =>
    index === 0 ? { status: 503 } : index === 1 ? new TypeError("fetch failed") : "ok",
  );
  const response = await fetchWithRetry(URL_WITH_KEY, { ...network, baseDelayMs: 100 });
  assert.equal(await response.text(), "ok");
  assert.deepEqual(network.sleeps, [100, 200]);
});

it("honors Retry-After on 429", async () => {
  const network = createFakeNetwork((_url, index) =>
    index === 0 ? { status: 429, headers: { "retry-after": "7" } } : "ok",
  );
  await fetchWithRetry(URL_WITH_KEY, network);
  assert.deepEqual(network.sleeps, [7000]);
});

it("gives up at once when Retry-After is too long to wait for", async () => {
  const network = createFakeNetwork(() => ({ status: 429, headers: { "retry-after": "3600" } }));
  await assert.rejects(fetchWithRetry(URL_WITH_KEY, network), HttpError);
  assert.equal(network.requests.length, 1);
});

it("stops after three attempts", async () => {
  const network = createFakeNetwork(() => ({ status: 500 }));
  await assert.rejects(fetchWithRetry(URL_WITH_KEY, network), /HTTP 500/);
  assert.equal(network.requests.length, 3);
});

it("does not retry other 4xx statuses", async () => {
  const network = createFakeNetwork(() => ({ status: 404 }));
  await assert.rejects(
    fetchWithRetry(URL_WITH_KEY, network),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
  assert.equal(network.requests.length, 1);
});

it("keeps API keys out of error messages", async () => {
  for (const reply of [{ status: 403 }, new TypeError("fetch failed")]) {
    await assert.rejects(
      fetchWithRetry(URL_WITH_KEY, createFakeNetwork(() => reply)),
      (error: unknown) =>
        error instanceof Error &&
        error.message.includes("https://api.test/works") &&
        !error.message.includes("secret"),
    );
  }
});

it("times out a request that never answers", async () => {
  const hangingFetch = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      // AbortSignal.timeout alone does not keep Node alive.
      const keepAlive = setTimeout(() => {}, 5_000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(init.signal?.reason);
      });
    })) as typeof fetch;
  await assert.rejects(
    fetchWithRetry("https://api.test/", { fetchImpl: hangingFetch, timeoutMs: 10, maxAttempts: 1 }),
    /timeout/i,
  );
});
