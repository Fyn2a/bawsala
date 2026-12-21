import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { ApiError, type GenerateContentParameters } from "@google/genai";

import { AiRequestError, createGeminiClient, DEFAULT_GEMINI_MODEL, type GeminiResponse } from "./client";
import { makeAnalysis, makePromptInput, makeTriage } from "./test-helpers";

const ENV_NAMES = ["GEMINI_API_KEY", "GEMINI_MODEL"] as const;
const savedEnv = ENV_NAMES.map((name) => [name, process.env[name]] as const);

beforeEach(() => ENV_NAMES.forEach((name) => delete process.env[name]));
afterEach(() => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

const reply = (data: unknown, input = 100, output = 20): GeminiResponse => ({
  text: typeof data === "string" ? data : JSON.stringify(data),
  usageMetadata: { promptTokenCount: input, candidatesTokenCount: output },
});
/** Trimmed from a real reply on the free tier. */
const quotaError = (quotaId: string, retryDelay: string) => {
  const description = "Generate content requests limit exceeded on Free Tier.";
  const details = [{ violations: [{ quotaId, description }] }, { "@type": "RetryInfo", retryDelay }];
  const error = { code: 429, message: "You exceeded your current quota.\nPlease retry.", details };
  return new ApiError({ message: JSON.stringify({ error }), status: 429 });
};
const httpError = (status: number) => new ApiError({ message: `HTTP ${status}`, status });

/** A client that plays back the replies in order, repeating the last one. */
function createClient(...replies: Array<GeminiResponse | Error>) {
  const calls: GenerateContentParameters[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const client = createGeminiClient({
    apiKey: "test-key",
    generateContent: async (params) => {
      calls.push(params);
      const next = replies[Math.min(calls.length, replies.length) - 1];
      if (next instanceof Error) {
        throw next;
      }
      return next;
    },
    now: () => clock,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { client, calls, sleeps };
}

describe("configuration", () => {
  it("needs an API key", () => {
    assert.throws(() => createGeminiClient(), /GEMINI_API_KEY is not set/);
  });

  it("takes the model from the option, then GEMINI_MODEL, then the default", () => {
    process.env.GEMINI_API_KEY = "test-key";
    assert.equal(createGeminiClient().model, DEFAULT_GEMINI_MODEL);
    process.env.GEMINI_MODEL = "from-env";
    assert.equal(createGeminiClient().model, "from-env");
    assert.equal(createGeminiClient({ model: "from-option" }).model, "from-option");
    process.env.GEMINI_MODEL = "";
    assert.equal(createGeminiClient().model, DEFAULT_GEMINI_MODEL);
  });
});

describe("requests", () => {
  it("asks for JSON that follows the schema of each stage", async () => {
    const { client, calls } = createClient(reply(makeTriage()), reply(makeAnalysis()));
    assert.deepEqual((await client.triagePaper(makePromptInput())).data, makeTriage());
    assert.deepEqual((await client.analyzePaper(makePromptInput())).data, makeAnalysis());

    assert.deepEqual(calls.map(({ config }) => config?.temperature), [0.1, 0.2]);
    for (const { config, model } of calls) {
      assert.equal(model, DEFAULT_GEMINI_MODEL);
      assert.equal(config?.responseMimeType, "application/json");
      assert.ok(config?.responseJsonSchema);
      assert.ok(config?.systemInstruction);
    }
  });

  it("reports token usage, and zero when the metadata is missing", async () => {
    const { client } = createClient(reply(makeTriage(), 321, 45), { text: JSON.stringify(makeTriage()) });
    assert.deepEqual((await client.triagePaper(makePromptInput())).usage, { inputTokens: 321, outputTokens: 45 });
    assert.deepEqual((await client.triagePaper(makePromptInput())).usage, { inputTokens: 0, outputTokens: 0 });
  });
});

describe("retries", () => {
  it("backs off exponentially on throttling, server and network errors", async () => {
    for (const error of [...[429, 500, 502, 503, 504].map(httpError), new TypeError("fetch failed")]) {
      const { client, calls, sleeps } = createClient(error, error, reply(makeTriage()));
      await client.triagePaper(makePromptInput());
      assert.equal(calls.length, 3, error.message);
      assert.ok(sleeps[0] >= 1_000 && sleeps[0] <= 1_500, `first delay ${sleeps[0]}`);
      assert.ok(sleeps[1] >= 2_000 && sleeps[1] <= 3_000, `second delay ${sleeps[1]}`);
    }
  });

  it("waits as long as a rate limit asks", async () => {
    const limit = quotaError("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "19s");
    const { client, sleeps } = createClient(limit, reply(makeTriage()));
    await client.triagePaper(makePromptInput());
    await client.triagePaper(makePromptInput());
    assert.deepEqual(sleeps, [20_000]);
  });

  it("keeps waiting when another request extends the pause", async () => {
    const perMinute = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
    const callTimes: number[] = [];
    let clock = 0;
    let releaseSecond = () => {};
    const secondIsThrottled = new Promise<void>((resolve) => (releaseSecond = resolve));
    const client = createGeminiClient({
      apiKey: "test-key",
      now: () => clock,
      generateContent: async () => {
        callTimes.push(clock);
        if (callTimes.length === 1) {
          throw quotaError(perMinute, "9s");
        }
        if (callTimes.length === 2) {
          await secondIsThrottled;
          throw quotaError(perMinute, "29s");
        }
        return reply(makeTriage());
      },
      sleepImpl: async (ms) => {
        const wakeAt = clock + ms;
        // The second request is throttled while the first one sleeps.
        releaseSecond();
        await new Promise((resolve) => setImmediate(resolve));
        clock = Math.max(clock, wakeAt);
      },
    });
    await Promise.all([client.triagePaper(makePromptInput()), client.triagePaper(makePromptInput())]);
    assert.deepEqual(callTimes, [0, 0, 30_000, 30_000]);
  });

  it("does not wait for a spent daily quota or a long delay, and gives a short reason", async () => {
    for (const [error, isDailyQuotaSpent] of [
      [quotaError("GenerateRequestsPerDayPerProject", "19s"), true],
      [quotaError("Other", "3600s"), false],
    ] as const) {
      const { client, sleeps } = createClient(error);
      await assert.rejects(client.triagePaper(makePromptInput()), {
        message: "HTTP 429: Generate content requests limit exceeded on Free Tier.",
        isDailyQuotaSpent,
      });
      assert.equal(sleeps.length, 0);
    }
  });

  it("gives up after three attempts", async () => {
    const { client, calls } = createClient(httpError(503));
    await assert.rejects(client.triagePaper(makePromptInput()), /HTTP 503/);
    assert.equal(calls.length, 3);
  });

  it("does not retry request or credential errors", async () => {
    for (const status of [400, 401, 403]) {
      const { client, calls, sleeps } = createClient(httpError(status));
      await assert.rejects(client.triagePaper(makePromptInput()), AiRequestError);
      assert.deepEqual([calls.length, sleeps.length], [1, 0], String(status));
    }
  });

  it("retries unusable replies and counts the tokens they cost", async () => {
    for (const bad of ["{not json", { ...makeTriage(), ksa_relevance_score: 9 }]) {
      const { client } = createClient(reply(bad, 100, 5), reply(makeTriage(), 100, 20));
      const { usage } = await client.triagePaper(makePromptInput());
      assert.deepEqual(usage, { inputTokens: 200, outputTokens: 25 });
    }
  });

  it("reports the tokens spent and the reason when every reply was unusable", async () => {
    const blocked = { usageMetadata: { promptTokenCount: 100 }, candidates: [{ finishReason: "SAFETY" }] };
    const { client } = createClient(blocked);
    await assert.rejects(client.analyzePaper(makePromptInput()), (error: unknown) => {
      assert.ok(error instanceof AiRequestError);
      assert.match(error.message, /no text \(SAFETY\)/);
      assert.deepEqual(error.usage, { inputTokens: 300, outputTokens: 0 });
      return true;
    });
  });
});
