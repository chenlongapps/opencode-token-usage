import { billingMode } from "./pricing/price-identity.js";
import { builtInPrice, freeReferencePrice } from "./pricing/pricing.js";
import type { AppliedRates, ContextUsage, CostStatus, ModelCost, ModelRef, Price, PriceCatalog, PriceSource, RequestDetails, Summary, TokenInput, Tokens, UsageMessage } from "./types.js";

export const modelKey = (model: Pick<ModelRef, "providerID" | "id">) => `${model.providerID}/${model.id}`;

const safe = (n: number | undefined) => n !== undefined && Number.isFinite(n) ? Math.max(0, n) : 0;

export function normalize(tokens?: TokenInput): Tokens {
  return {
    input: safe(tokens?.input), output: safe(tokens?.output), reasoning: safe(tokens?.reasoning),
    cache: { read: safe(tokens?.cache?.read), write: safe(tokens?.cache?.write) },
  };
}

export const incoming = (t: Tokens) => t.input + t.cache.read + t.cache.write;
export const total = (t: Tokens) => incoming(t) + t.output + t.reasoning;

// Matches OpenCode 2.0.11 SessionUsage.calculateCost: thresholds are exclusive.
function selectedPrice(tokens: Tokens, prices: readonly Price[]): Price | undefined {
  const tier = prices.filter(p => p.tier && incoming(tokens) > p.tier.size)
    .sort((a, b) => b.tier!.size - a.tier!.size)[0];
  return tier ?? prices.find(p => !p.tier);
}

export function estimate(tokens: Tokens, prices: readonly Price[] = []) {
  const price = selectedPrice(tokens, prices);
  const rates = [price?.input, price?.output, price?.reasoning ?? price?.output, price?.cache?.read, price?.cache?.write];
  const quantities = [tokens.input, tokens.output, tokens.reasoning, tokens.cache.read, tokens.cache.write];
  return {
    cost: quantities.reduce((sum, quantity, index) => sum + quantity * safe(rates[index]), 0) / 1_000_000,
    defaultPrice: total(tokens) > 0 && (!price || rates.some((rate, index) => quantities[index]! > 0
      && (rate === undefined || !Number.isFinite(rate) || rate < 0))),
  };
}

interface PricedMessage {
  cost: number;
  source: PriceSource;
  price: Price;
  prices: readonly Price[];
}

function priceMessage(tokens: Tokens, model: ModelRef | undefined, catalog: PriceCatalog): PricedMessage | undefined {
  if (!model) return undefined;
  // OpenCode's model list has a single cost per ID and no variant-specific
  // tariff. Do not mistake the base model's cost for a named serving mode.
  let prices = (billingMode(model) ? undefined : catalog.get(modelKey(model))) ?? [];
  let source: PriceSource = "OpenCode";
  let value = estimate(tokens, prices);
  // Zero on its own is not evidence of a Free SKU. Only verified Free links
  // contribute a paid benchmark; ordinary zero rates and promotions remain zero.
  if (value.defaultPrice || value.cost === 0) {
    const runtime = selectedPrice(tokens, prices);
    const hasPositiveRate = [runtime?.input, runtime?.output, runtime?.reasoning, runtime?.cache?.read, runtime?.cache?.write]
      .some(rate => rate !== undefined && Number.isFinite(rate) && rate > 0);
    const reference = value.defaultPrice || !hasPositiveRate ? freeReferencePrice(model)?.prices : undefined;
    if (reference) {
      const result = estimate(tokens, reference);
      const price = selectedPrice(tokens, reference);
      if (!result.defaultPrice && price) return { cost: result.cost, source: "Free usage reference", price, prices: reference };
    }
    const entry = builtInPrice(model);
    const replaceZero = entry?.zeroException === modelKey(model).toLowerCase()
      && !hasPositiveRate;
    if (value.defaultPrice || replaceZero) {
      const fallback = entry?.prices ?? [];
      value = estimate(tokens, fallback);
      prices = fallback;
      source = "Built-in snapshot";
    }
  }
  const price = selectedPrice(tokens, prices);
  return value.defaultPrice || !price ? undefined : { cost: value.cost, source, price, prices };
}

const validRate = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;

function appliedRates(value: PricedMessage): AppliedRates {
  const lowerExclusive = value.price.tier?.size;
  const next = value.prices.reduce((size, price) => {
    const threshold = price.tier?.size;
    return threshold !== undefined && threshold > (lowerExclusive ?? -Infinity) && threshold < size ? threshold : size;
  }, Infinity);
  return {
    source: value.source,
    lowerExclusive,
    upperInclusive: Number.isFinite(next) ? next : undefined,
    calls: 1,
    rates: {
      input: validRate(value.price.input),
      output: validRate(value.price.output),
      reasoning: validRate(value.price.reasoning ?? value.price.output),
      cacheRead: validRate(value.price.cache?.read),
      cacheWrite: validRate(value.price.cache?.write),
    },
  };
}

function costStatus(known: number, missing: number): CostStatus {
  if (missing > 0) return known > 0 ? "partial" : "unavailable";
  return known > 0 ? "complete" : "empty";
}

/** Prices every call with its recorded model. An exactly linked Free SKU can
 * add a paid benchmark to the estimate; every call uses a single schedule. */
export function summarize(messages: Iterable<UsageMessage>, catalog: PriceCatalog = new Map()): Summary {
  const tokens = normalize();
  let cost = 0;
  let steps = 0;
  let calls = 0;
  let knownCosts = 0;
  let missingCosts = 0;
  for (const message of messages) {
    // Matches OpenCode SessionStats: every assistant message is one step,
    // with or without reported usage; compaction and user messages are not.
    if (message.type === "assistant") steps++;
    if (message.type !== "assistant" && message.type !== "compaction") continue;
    const t = normalize(message.tokens);
    tokens.input += t.input;
    tokens.output += t.output;
    tokens.reasoning += t.reasoning;
    tokens.cache.read += t.cache.read;
    tokens.cache.write += t.cache.write;
    if (total(t) === 0) continue;
    // Same population the per-model rows price, so the dialog's call count reconciles with them.
    calls++;
    const value = priceMessage(t, message.model, catalog);
    if (value === undefined) missingCosts++;
    else { cost += value.cost; knownCosts++; }
  }
  return {
    tokens, total: total(tokens), cacheRate: incoming(tokens) ? tokens.cache.read / incoming(tokens) : 0,
    steps, calls, cost, costStatus: costStatus(knownCosts, missingCosts),
  };
}

/** Groups the same per-message estimates used by the tree total; unlabelled calls stay visible. */
export function summarizeModels(messages: Iterable<UsageMessage>, catalog: PriceCatalog = new Map()): ModelCost[] {
  const groups = new Map<string | undefined, { calls: number; tokens: number; cost: number; known: number; missing: number; rates: Map<string, AppliedRates> }>();
  for (const message of messages) {
    if (message.type !== "assistant" && message.type !== "compaction") continue;
    const tokens = normalize(message.tokens);
    const count = total(tokens);
    if (count === 0) continue;
    const key = message.model && modelKey(message.model);
    const group = groups.get(key) ?? { calls: 0, tokens: 0, cost: 0, known: 0, missing: 0, rates: new Map<string, AppliedRates>() };
    group.calls++;
    group.tokens += count;
    const value = priceMessage(tokens, message.model, catalog);
    if (value === undefined) group.missing++;
    else {
      group.cost += value.cost;
      group.known++;
      const applied = appliedRates(value);
      const rateKey = JSON.stringify([applied.source, applied.lowerExclusive, applied.upperInclusive, ...Object.values(applied.rates)]);
      const existing = group.rates.get(rateKey);
      if (existing) existing.calls++;
      else group.rates.set(rateKey, applied);
    }
    groups.set(key, group);
  }
  return [...groups].map(([model, group]) => ({
    model: model ?? "Unknown model", calls: group.calls, tokens: group.tokens,
    cost: group.cost, costStatus: costStatus(group.known, group.missing),
    appliedRates: [...group.rates.values()].sort((a, b) => {
      const lowerA = a.lowerExclusive ?? -Infinity, lowerB = b.lowerExclusive ?? -Infinity;
      return lowerA === lowerB ? a.source.localeCompare(b.source) : lowerA - lowerB;
    }),
    unpricedCalls: group.missing,
  })).sort((a, b) => b.cost - a.cost || a.model.localeCompare(b.model));
}

const usableLimit = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const usableTime = (value: number | undefined): value is number => value !== undefined && value >= 0 && Number.isFinite(new Date(value).getTime());

// Matches the OpenCode 2.0.10 sidebar: the last assistant message with tokens that follows
// the last completed compaction carries the current context size. Running or failed
// compactions do not reset it. Missing token reports are skipped, while an explicit
// zero report is not replaced by older usage. Request details need no model limit.
export function requestDetails(
  messages: readonly UsageMessage[], revertMessageID?: string,
): RequestDetails | undefined {
  // The staged revert excludes its boundary message and every later message.
  // Session.message.list is ascending; an absent marker can occur during a
  // concurrent commit, in which case the ordered ID still gives the cutoff.
  const found = revertMessageID ? messages.findIndex(message => message.id === revertMessageID) : -1;
  const next = revertMessageID && found < 0 ? messages.findIndex(message => message.id > revertMessageID) : -1;
  const end = !revertMessageID ? messages.length : found >= 0 ? found
    : next >= 0 ? next : messages.length;
  let boundary = -1;
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.type === "compaction" && message.status === "completed") { boundary = index; break; }
  }
  for (let index = end - 1; index > boundary; index--) {
    const message = messages[index]!;
    if (message.type !== "assistant" || !message.tokens) continue;
    const tokens = normalize(message.tokens);
    const used = total(tokens);
    const time = [message.time?.streamed, message.time?.completed, message.time?.created].find(usableTime);
    return used > 0 ? { tokens, total: used, time } : undefined;
  }
  return undefined;
}

export function contextUsage(messages: readonly UsageMessage[], limit?: number, revertMessageID?: string): ContextUsage | undefined {
  if (!usableLimit(limit)) return undefined;
  const request = requestDetails(messages, revertMessageID);
  return request ? { used: request.total, limit, percent: request.total / limit * 100 } : undefined;
}