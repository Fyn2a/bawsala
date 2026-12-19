export const USER_AGENT = "BawsalaBio/0.1 (+https://github.com/bawsala-bio)";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 1_000;
/** A longer Retry-After means a spent quota, not a brief throttle, so waiting is pointless. */
const MAX_RETRY_AFTER_MS = 60_000;

export type FetchWithRetryOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Delay before the first retry; doubles on each later one. */
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
};

export class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} from ${redactUrl(url)}`);
    this.name = "HttpError";
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Drops the query string, which can hold API keys and would reach logs and pipeline_runs. */
function redactUrl(url: string): string {
  return url.split("?", 1)[0];
}

function parseRetryAfter(header: string | null): number {
  if (!header) {
    return 0;
  }
  const seconds = Number(header);
  const delayMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(delayMs) ? 0 : Math.max(0, delayMs);
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  // Node reports "fetch failed" and puts the useful part (ECONNRESET, ENOTFOUND) in the cause.
  const code = (error.cause as { code?: string } | undefined)?.code;
  return code ? `${error.message} (${code})` : error.message;
}

/**
 * GET with a timeout, retrying on HTTP 429, 5xx, timeouts and network errors.
 * Resolves only for 2xx responses, with the body already downloaded so that a stalled or
 * truncated body is retried too. Throws HttpError for other statuses.
 */
export async function fetchWithRetry(
  url: string | URL,
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const {
    headers,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    fetchImpl = fetch,
    sleepImpl = sleep,
  } = options;
  const target = String(url);

  for (let attempt = 1; ; attempt += 1) {
    let failure: Error;
    let retryAfterMs = 0;

    try {
      const response = await fetchImpl(target, {
        headers: { "User-Agent": USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) {
        const body = await response.arrayBuffer();
        return new Response(body.byteLength > 0 ? body : null, {
          status: response.status,
          headers: response.headers,
        });
      }
      failure = new HttpError(response.status, target);
      retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
      await response.body?.cancel();
    } catch (error) {
      failure = new Error(`Request to ${redactUrl(target)} failed: ${describeNetworkError(error)}`, {
        cause: error,
      });
    }

    const isRetryable =
      !(failure instanceof HttpError) || failure.status === 429 || failure.status >= 500;
    if (!isRetryable || attempt >= maxAttempts || retryAfterMs > MAX_RETRY_AFTER_MS) {
      throw failure;
    }
    // Retry-After may lengthen the backoff but never shorten it below the polite minimum.
    await sleepImpl(Math.max(retryAfterMs, baseDelayMs * 2 ** (attempt - 1)));
  }
}
