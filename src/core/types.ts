export interface Tokens {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface TokenInput {
  input?: number;
  output?: number;
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface Price {
  tier?: { type: "context"; size: number };
  input?: number;
  output?: number;
  /** Optional separate rate when reasoning differs from ordinary output. */
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface ModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

export type PriceCatalog = ReadonlyMap<string, readonly Price[]>;

export interface UsageMessage {
  id: string;
  type: string;
  status?: string;
  finish?: string;
  error?: unknown;
  retry?: unknown;
  model?: ModelRef;
  cost?: number;
  tokens?: TokenInput;
  time?: { created: number; firstToken?: number; streamed?: number; completed?: number };
  content?: readonly UsageContent[];
}

export type UsageContent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string; native?: Readonly<Record<string, unknown>>; time?: { created: number; completed?: number } }
  | { type: "tool"; time: { created: number; ran?: number; completed?: number } }
  | { type: string; text?: string; native?: Readonly<Record<string, unknown>>; time?: { created: number; completed?: number } };

export type CostStatus = "empty" | "complete" | "partial" | "unavailable";

export type PriceSource = "OpenCode" | "Built-in snapshot" | "Free usage reference";

export interface AppliedRates {
  source: PriceSource;
  lowerExclusive: number | undefined;
  upperInclusive: number | undefined;
  calls: number;
  rates: {
    input: number | undefined;
    output: number | undefined;
    reasoning: number | undefined;
    cacheRead: number | undefined;
    cacheWrite: number | undefined;
  };
}

export interface Summary {
  tokens: Tokens;
  total: number;
  cacheRate: number;
  steps: number;
  calls: number;
  cost: number;
  costStatus: CostStatus;
}

export interface ModelCost {
  model: string;
  calls: number;
  tokens: number;
  cost: number;
  costStatus: CostStatus;
  appliedRates: readonly AppliedRates[];
  unpricedCalls: number;
}

export interface ContextUsage {
  used: number;
  limit: number;
  percent: number;
}

export interface RequestDetails {
  tokens: Tokens;
  total: number;
  /** The selected assistant's stream end, completion, or creation time, in that order. */
  time?: number | undefined;
}