import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { prisma } from "../prisma";
import { FREE_PLAN_ID, isPaidPeriodOver } from "../planPurchaseSettlement";
import { aiPlanCap } from "./planCaps";

/**
 * The only door to the AI service. AI help is off until a super admin sets a monthly limit in rupees AND the server
 * has an API key; every request first holds the most it can cost, so requests at the same time cannot pass the limit.
 * Nothing that was sent or answered is stored, only what it cost.
 */

export const AI_MODEL = "claude-opus-5-6";
/** US dollars for a million tokens. */
const PRICE = { input: 4, output: 20 };
/** When the model declines and another one answers: both are paid for, so this counts on the high side. */
const FALLBACK_PRICE = { input: 10, output: 50 };
/** Rupees for a dollar, set a little high so the limit is never passed because of the exchange rate. */
const DEFAULT_USD_INR = 100;
const MAX_OUTPUT_TOKENS = 16_000;
const TOKENS_PER_PICTURE = 6_000;
const TIMEOUT_MS = 120_000;
const BUDGET_LOCK = 7_400_131;

export type AiErrorCode = "AI_OFF" | "AI_LIMIT_REACHED" | "AI_DAILY_LIMIT" | "AI_PLAN_LIMIT" | "AI_FAILED";
const STATUS: Record<AiErrorCode, number> = { AI_OFF: 503, AI_LIMIT_REACHED: 503, AI_DAILY_LIMIT: 429, AI_PLAN_LIMIT: 429, AI_FAILED: 502 };

export class AiError extends Error {
  readonly status: number;
  constructor(public readonly code: AiErrorCode, message: string) {
    super(message);
    this.status = STATUS[code];
  }
}

const usdInr = () => {
  const rate = Number(process.env.AI_USD_INR);
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_INR;
};

export function aiCostPaise(tokens: { input: number; output: number }, price = PRICE): number {
  return Math.ceil(((tokens.input * price.input + tokens.output * price.output) / 1_000_000) * usdInr() * 100);
}

export const aiKeyReady = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

/** Midnight on the first of this month in India, where the limit is set and paid. */
export function monthStart(now = new Date()): Date {
  const india = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), 1) - 330 * 60_000);
}

async function monthlyLimitPaise(): Promise<number> {
  const settings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { aiMonthlyLimitInr: true } });
  return (settings?.aiMonthlyLimitInr ?? 0) * 100;
}

export async function aiSpentPaise(now = new Date()): Promise<number> {
  const sum = await prisma.aiUsage.aggregate({ where: { createdAt: { gte: monthStart(now) } }, _sum: { costPaise: true } });
  return sum._sum.costPaise ?? 0;
}

/** Whether to offer AI help at all. The screens hide it when this is false; every form works without it. */
export async function aiAvailable(shareOfLimit = 1): Promise<boolean> {
  if (!aiKeyReady()) return false;
  const limit = (await monthlyLimitPaise()) * shareOfLimit;
  return limit > 0 && (await aiSpentPaise()) < limit;
}

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 }));

export interface AiPicture { mediaType: "image/jpeg" | "image/png" | "image/webp"; data: Buffer }

export interface AiRequest<T extends z.ZodType> {
  feature: string;
  userId: string;
  organizerId: string | null;
  /** Requests one organizer may make for this feature in 24 hours. */
  dailyLimit: number;
  system: string;
  text: string;
  pictures?: AiPicture[];
  answer: T;
  effort?: "low" | "medium" | "high";
  /** The most the answer can be long, thinking included. A smaller one holds less of the monthly limit while it runs. */
  maxOutputTokens?: number;
  /** The part of the monthly limit this feature may reach, so that many visitors asking cannot use up what organizers need. */
  shareOfLimit?: number;
  /** What the person can do instead, said when AI help cannot answer. */
  instead?: string;
}

const instead = (request: Pick<AiRequest<z.ZodType>, "instead">) => request.instead ?? "You can fill in the form yourself.";

async function holdBudget(request: AiRequest<z.ZodType>, mostPaise: number): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BUDGET_LOCK})`;
    const settings = await tx.platformSettings.findUnique({ where: { id: "singleton" }, select: { aiMonthlyLimitInr: true } });
    const limit = (settings?.aiMonthlyLimitInr ?? 0) * 100 * (request.shareOfLimit ?? 1);
    if (limit <= 0) throw new AiError("AI_OFF", `AI help is switched off right now. ${instead(request)}`);
    const spent = await tx.aiUsage.aggregate({ where: { createdAt: { gte: monthStart() } }, _sum: { costPaise: true } });
    if ((spent._sum.costPaise ?? 0) + mostPaise > limit) {
      throw new AiError("AI_LIMIT_REACHED", `AI help has reached its limit for this month. ${instead(request)}`);
    }
    const today = await tx.aiUsage.count({
      where: {
        feature: request.feature,
        ...(request.organizerId ? { organizerId: request.organizerId } : { userId: request.userId }),
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
      },
    });
    if (today >= request.dailyLimit) {
      throw new AiError("AI_DAILY_LIMIT", `You have used AI help ${request.dailyLimit} times today. Try again tomorrow. ${instead(request)}`);
    }
    if (request.organizerId) {
      const subscription = await tx.subscription.findFirst({ where: { organizerId: request.organizerId }, orderBy: { createdAt: "desc" } });
      // A paid plan whose period is over counts as Free from that moment, as everywhere else.
      const planId = subscription ? (isPaidPeriodOver(subscription) ? FREE_PLAN_ID : subscription.planId) : FREE_PLAN_ID;
      const cap = aiPlanCap(planId, request.feature);
      if (cap !== null) {
        const thisMonth = await tx.aiUsage.count({
          where: { feature: request.feature, organizerId: request.organizerId, status: { not: "failed" }, createdAt: { gte: monthStart() } },
        });
        if (thisMonth >= cap) {
          throw new AiError("AI_PLAN_LIMIT", `Your plan includes ${cap} uses of this AI help each month and they are used up. It starts again next month, or you can upgrade your plan. ${instead(request)}`);
        }
      }
    }
    const row = await tx.aiUsage.create({
      data: { feature: request.feature, organizerId: request.organizerId, userId: request.userId, model: AI_MODEL, costPaise: mostPaise },
    });
    return row.id;
  });
}

const failed = (request: Pick<AiRequest<z.ZodType>, "instead">) => `AI help could not finish this time. Try again. ${instead(request)}`;

/** Asks once and returns an answer that has the asked shape, or throws an AiError whose message can be shown as it is. */
export async function askAi<T extends z.ZodType>(request: AiRequest<T>): Promise<z.infer<T>> {
  if (!aiKeyReady()) throw new AiError("AI_OFF", `AI help is switched off right now. ${instead(request)}`);
  const pictures = request.pictures ?? [];
  const maxOutput = request.maxOutputTokens ?? MAX_OUTPUT_TOKENS;
  // Half the bytes is more tokens than any language we read needs, so the hold is never too small.
  const mostInput = Math.ceil(Buffer.byteLength(request.system + request.text) / 2) + pictures.length * TOKENS_PER_PICTURE + 4_000;
  const usageId = await holdBudget(request, aiCostPaise({ input: mostInput, output: maxOutput }));

  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await anthropic().beta.messages.create({
      model: AI_MODEL,
      max_tokens: maxOutput,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: request.effort ?? "medium", format: betaZodOutputFormat(request.answer) },
      system: request.system,
      messages: [
        {
          role: "user",
          content: [
            ...pictures.map((p) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: p.mediaType, data: p.data.toString("base64") },
            })),
            { type: "text" as const, text: request.text },
          ],
        },
      ],
    });
  } catch (error) {
    // The service answered with an error: nothing was charged. No answer at all may still be charged, so the hold stays.
    const answered = error instanceof Anthropic.APIError && typeof error.status === "number";
    await prisma.aiUsage.update({ where: { id: usageId }, data: { status: "failed", ...(answered ? { costPaise: 0 } : {}) } });
    console.error("ai.request_failed", {
      feature: request.feature,
      status: error instanceof Anthropic.APIError ? error.status : undefined,
      kind: error instanceof Error ? error.name : "unknown",
    });
    throw new AiError("AI_FAILED", failed(request));
  }

  const { usage } = message;
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const answer = message.stop_reason === "end_turn" ? readAnswer(message, request.answer) : null;
  await prisma.aiUsage.update({
    where: { id: usageId },
    data: {
      status: answer ? "done" : "failed",
      model: message.model.slice(0, 60),
      inputTokens: input,
      outputTokens: usage.output_tokens,
      costPaise: aiCostPaise({ input, output: usage.output_tokens }, message.model === AI_MODEL ? PRICE : FALLBACK_PRICE),
    },
  });
  if (!answer) {
    console.error("ai.no_usable_answer", { feature: request.feature, stopReason: message.stop_reason });
    throw new AiError("AI_FAILED", failed(request));
  }
  return answer.value;
}

function readAnswer<T extends z.ZodType>(message: Anthropic.Beta.BetaMessage, shape: T): { value: z.infer<T> } | null {
  const text = message.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").at(-1)?.text;
  if (!text) return null;
  try {
    const parsed = shape.safeParse(JSON.parse(text));
    return parsed.success ? { value: parsed.data } : null;
  } catch {
    return null;
  }
}
