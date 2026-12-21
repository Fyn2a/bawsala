import { GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { z } from "zod";

import { sleep } from "../lib/http";
import { buildAnalysisPrompt, buildTriagePrompt, type Prompt, type PromptPaperInput } from "./prompts";
import {
  paperAnalysisOutputSchema,
  toResponseJsonSchema,
  triageOutputSchema,
  type PaperAnalysisOutput,
  type PaperTriageOutput,
} from "./schemas";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const TRIAGE_TEMPERATURE = 0.1;
const ANALYSIS_TEMPERATURE = 0.2;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 1_000;
/** Added to the delay the API asks for, which it rounds down to whole seconds. */
const RATE_LIMIT_MARGIN_MS = 1_000;
/** Rate limits reset every minute. A longer delay means that waiting is pointless. */
const MAX_RETRY_DELAY_MS = 65_000;
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);

export type TokenUsage = { inputTokens: number; outputTokens: number };
export type AiResult<T> = { data: T; usage: TokenUsage };

export interface AiClient {
  readonly model: string;
  triagePaper(input: PromptPaperInput): Promise<AiResult<PaperTriageOutput>>;
  analyzePaper(input: PromptPaperInput): Promise<AiResult<PaperAnalysisOutput>>;
}

/** The request failed for good. `usage` holds what its attempts were still billed for. */
export class AiRequestError extends Error {
  constructor(
    message: string,
    readonly usage: TokenUsage,
    /** The daily quota is used up, so every other request today would fail too. */
    readonly isDailyQuotaSpent: boolean = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AiRequestError";
  }
}

/** The part of the SDK's response used here, so that tests can supply plain objects. */
export type GeminiResponse = {
  text?: string;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  candidates?: Array<{ finishReason?: string }>;
};

export type GeminiClientOptions = {
  apiKey?: string;
  model?: string;
  /** Test injection points. */
  generateContent?: (params: GenerateContentParameters) => Promise<GeminiResponse>;
  sleepImpl?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** The parts of Google's JSON error body used here. The SDK puts the body in `error.message`. */
const errorBodySchema = z.object({
  error: z.object({
    message: z.string(),
    details: z
      .array(
        z.looseObject({
          retryDelay: z.string().optional(),
          violations: z
            .array(z.looseObject({ quotaId: z.string().optional(), description: z.string().optional() }))
            .optional(),
        }),
      )
      .default([]),
  }),
});

type Failure = {
  message: string;
  isRetryable: boolean;
  retryDelayMs: number;
  isDailyQuotaSpent?: boolean;
};

/** HTTP errors retry by status. Network failures and unusable replies carry none, and do retry. */
function describeFailure(error: unknown): Failure {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== "number") {
    return { message, isRetryable: true, retryDelayMs: 0 };
  }
  const isRetryable = RETRYABLE_STATUSES.has(status);
  let body: z.infer<typeof errorBodySchema>;
  try {
    body = errorBodySchema.parse(JSON.parse(message));
  } catch {
    return { message: `HTTP ${status}: ${message}`, isRetryable, retryDelayMs: 0 };
  }

  const { details, message: summary } = body.error;
  const violations = details.flatMap((detail) => detail.violations ?? []);
  const reason = violations.find(({ description }) => description)?.description ?? summary.split("\n", 1)[0];
  const delaySeconds = details.map(({ retryDelay }) => parseFloat(retryDelay ?? "0") || 0);
  // A spent daily quota comes back tomorrow, whatever delay the reply suggests.
  const isDailyQuotaSpent = violations.some(({ quotaId }) => quotaId?.includes("PerDay"));
  return {
    message: `HTTP ${status}: ${reason}`,
    isRetryable: isRetryable && !isDailyQuotaSpent,
    retryDelayMs: Math.max(0, ...delaySeconds) * 1_000,
    isDailyQuotaSpent,
  };
}

function parseReply<Output>(schema: z.ZodType<Output>, response: GeminiResponse): Output {
  if (!response.text) {
    const reason = response.candidates?.[0]?.finishReason ?? "no candidates";
    throw new Error(`Gemini returned no text (${reason})`);
  }
  let json: unknown;
  try {
    json = JSON.parse(response.text);
  } catch (error) {
    throw new Error("Gemini returned malformed JSON", { cause: error });
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Gemini reply broke the schema at ${issue?.path.join(".")}: ${issue?.message}`);
  }
  return result.data;
}

export function createGeminiClient(options: GeminiClientOptions = {}): AiClient {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set. Add it to .env.local (see .env.example).");
  }
  const model = options.model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const { sleepImpl = sleep, now = Date.now } = options;
  // The SDK does not retry unless asked to, so the loop below is the only one.
  const sdk = new GoogleGenAI({ apiKey, httpOptions: { timeout: REQUEST_TIMEOUT_MS } });
  const generateContent =
    options.generateContent ?? ((params: GenerateContentParameters) => sdk.models.generateContent(params));

  // When the rate limit is hit, every request waits. Otherwise the others would keep taking the
  // places that free up, and the throttled one could run out of attempts.
  let resumeAt = 0;

  async function request<Output>(
    { systemInstruction, contents }: Prompt,
    schema: z.ZodType<Output>,
    temperature: number,
  ): Promise<AiResult<Output>> {
    const params: GenerateContentParameters = {
      model,
      contents,
      config: {
        systemInstruction,
        temperature,
        responseMimeType: "application/json",
        responseJsonSchema: toResponseJsonSchema(schema),
      },
    };
    // Summed over attempts: a reply that fails validation is billed like any other.
    const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

    for (let attempt = 1; ; attempt += 1) {
      // Checked again after each wait: another request may have extended the pause meanwhile.
      while (resumeAt > now()) {
        await sleepImpl(resumeAt - now());
      }
      try {
        const response = await generateContent(params);
        usage.inputTokens += response.usageMetadata?.promptTokenCount ?? 0;
        usage.outputTokens += response.usageMetadata?.candidatesTokenCount ?? 0;
        return { data: parseReply(schema, response), usage };
      } catch (error) {
        const { message, isRetryable, retryDelayMs, isDailyQuotaSpent } = describeFailure(error);
        if (!isRetryable || attempt >= MAX_ATTEMPTS || retryDelayMs > MAX_RETRY_DELAY_MS) {
          throw new AiRequestError(message, usage, isDailyQuotaSpent, { cause: error });
        }
        if (retryDelayMs > 0) {
          resumeAt = Math.max(resumeAt, now() + retryDelayMs + RATE_LIMIT_MARGIN_MS);
          continue;
        }
        // Jitter keeps parallel requests that failed together from retrying together.
        const delayMs = BASE_DELAY_MS * 2 ** (attempt - 1);
        await sleepImpl(delayMs + Math.random() * (delayMs / 2));
      }
    }
  }

  return {
    model,
    triagePaper: (input) => request(buildTriagePrompt(input), triageOutputSchema, TRIAGE_TEMPERATURE),
    analyzePaper: (input) =>
      request(buildAnalysisPrompt(input), paperAnalysisOutputSchema, ANALYSIS_TEMPERATURE),
  };
}
