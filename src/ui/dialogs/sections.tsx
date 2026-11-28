import type { Plugin } from "@opencode/plugin/tui";
import { For, Show } from "solid-js";
import type { ContextUsage, ModelCost, RequestDetails, Summary } from "../../core/types.js";
import { bar, breakdownRows, countLabel, formatCompact, formatEstimatedCost, formatRateTier, rateRows, requestRows, summaryRows } from "../presentation.js";
import type { ContextSources } from "../../services/context/context-sources.js";

type Theme = Plugin.Context["theme"]["text"];

function requestRowsList(theme: Theme, rows: readonly (readonly [string, string])[], pairColumns: boolean) {
  const half = Math.ceil(rows.length / 2);
  const columns = [rows.slice(0, half), rows.slice(half)];
  const cell = ([label, value]: readonly [string, string]) => (
    <box flexDirection="row" justifyContent="space-between" gap={2}>
      <text fg={theme.muted} flexShrink={0}>{label}</text>
      <text fg={theme.base} wrapMode="word" minWidth={0}>{value}</text>
    </box>
  );
  return pairColumns
    ? <box flexDirection="row" gap={2}>{columns.map(column => <box flexDirection="column" flexGrow={1} minWidth={0}>{column.map(cell)}</box>)}</box>
    : <box flexDirection="column">{rows.map(cell)}</box>;
}

function barRow(theme: Theme, percent: number, size: number) {
  const cells = bar(percent, size);
  return (
    <box flexDirection="row">
      <text fg={theme.base} wrapMode="none">{"█".repeat(cells.filled)}</text>
      <text fg={theme.muted} wrapMode="none">{"░".repeat(cells.empty)}</text>
    </box>
  );
}

export function ContextWindowSection(props: {
  theme: () => Theme;
  context: () => ContextUsage | undefined;
  number: (value: number) => string;
  barWidth: () => number;
}) {
  return (
    <box>
      <text fg={props.theme().base}><b>Context Window</b></text>
      <Show when={props.context()} fallback={<text fg={props.theme().muted}>Context usage unavailable</text>}>
        {(details) => (
          <box>
            <box flexDirection="row" justifyContent="space-between" gap={2}>
              <text fg={props.theme().muted} flexShrink={0}>Used / Limit</text>
              <text fg={props.theme().base} wrapMode="word" minWidth={0}>
                {props.number(details().used)} / {props.number(details().limit)} ({details().percent.toFixed(1)}%)
              </text>
            </box>
            {barRow(props.theme(), details().percent, props.barWidth())}
          </box>
        )}
      </Show>
    </box>
  );
}

export function LastRequestSection(props: {
  theme: () => Theme;
  request: () => RequestDetails | undefined;
  time: () => string | undefined;
  compact: () => boolean;
  pairColumns: () => boolean;
}) {
  return (
    <box>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={props.theme().base}><b>Last Request</b></text>
        <Show when={props.time()}>{(time) => (
          <text fg={props.theme().muted}>{time()}</text>
        )}</Show>
      </box>
      <Show when={props.request()} fallback={<text fg={props.theme().muted}>Request usage unavailable</text>}>
        {(details) => <box>{requestRowsList(props.theme(), requestRows(details(), props.compact()), props.pairColumns())}</box>}
      </Show>
    </box>
  );
}

export function ContextBreakdownSection(props: {
  theme: () => Theme;
  sources: () => ContextSources | undefined;
  detailed: () => boolean;
  number: (value: number) => string;
  barWidth: () => number;
}) {
  return (
    <box>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={props.theme().base}><b>Context Breakdown</b></text>
        <Show when={props.sources()}>{(captured) => (
          <text fg={props.theme().muted}>{new Date(captured().capturedAt).toLocaleTimeString()}</text>
        )}</Show>
      </box>
      <Show when={props.sources()} fallback={<text fg={props.theme().muted}>Source estimates unavailable (no request snapshot or RPC)</text>}>
        {(captured) => <For each={breakdownRows(captured(), props.detailed())}>{(row) => (
          <box flexDirection="row" gap={1}>
            <box width={14} flexShrink={0}><text fg={props.theme().muted}>{row.label}</text></box>
            <box flexShrink={0} width={props.barWidth()}>{barRow(props.theme(), row.percent, props.barWidth())}</box>
            <text fg={props.theme().base} flexShrink={0}>{props.number(row.tokens)}</text>
            <text fg={props.theme().muted} flexShrink={0}>{row.percent.toFixed(1)}%</text>
          </box>
        )}</For>}
      </Show>
    </box>
  );
}

export function SessionSection(props: {
  theme: () => Theme;
  summary: () => Summary | undefined;
  runtime: () => string | undefined;
  detailed: () => boolean;
}) {
  return (
    <box>
      <text fg={props.theme().base}><b>Session</b></text>
      <Show when={props.summary()} fallback={<text fg={props.theme().muted}>Session usage unavailable</text>}>
        {(summary) => (
          <Show when={props.detailed()} fallback={
            <text fg={props.theme().base} wrapMode="word">
              {countLabel(summary().steps, "step")} · {countLabel(summary().calls, "call")} · {formatCompact(summary().total)} tokens · {(summary().cacheRate * 100).toFixed(1)}% cached{formatEstimatedCost(summary().cost, summary().costStatus) ? ` · ${formatEstimatedCost(summary().cost, summary().costStatus)}` : ""}
            </text>
          }>
            <For each={summaryRows(summary())}>{([label, value]) => (
              <box flexDirection="row" justifyContent="space-between" gap={2}>
                <text fg={props.theme().muted} flexShrink={0}>{label}</text>
                <text fg={props.theme().base}>{value}</text>
              </box>
            )}</For>
          </Show>
        )}
      </Show>
      <Show when={props.runtime()}>{(time) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={props.theme().muted} wrapMode="word" minWidth={0}>Run Time (this session)</text>
          <text fg={props.theme().base} wrapMode="word" minWidth={0}>{time()}</text>
        </box>
      )}</Show>
    </box>
  );
}

export function ByModelSection(props: {
  theme: () => Theme;
  models: () => readonly ModelCost[];
  detailed: () => boolean;
  number: (value: number) => string;
  pairColumns: () => boolean;
}) {
  return (
    <box>
      <text fg={props.theme().base}><b>By Model</b></text>
      <Show when={props.detailed() && props.models().length}>
        <text fg={props.theme().muted} wrapMode="word">Rates used for Est. Cost · USD / 1M text tokens · incoming = Input + Cache Read + Cache Write</text>
      </Show>
      <Show when={props.models().length} fallback={<text fg={props.theme().muted}>No model usage yet</text>}>
        <For each={props.models()}>{(model) => (
          <box>
            <box flexDirection="row" justifyContent="space-between" gap={2}>
              <text fg={props.theme().base} wrapMode="word" minWidth={0} flexGrow={1}>{model.model}</text>
              <text fg={props.theme().base} flexShrink={0}>{formatEstimatedCost(model.cost, model.costStatus) ?? ""}</text>
            </box>
            <text fg={props.theme().muted}>{props.number(model.tokens)} tokens · {countLabel(model.calls, "call")}</text>
            <Show when={!props.detailed() && model.appliedRates.some(rates => rates.source === "Free usage reference")}>
              <text fg={props.theme().muted}>Includes free usage reference</text>
            </Show>
            <Show when={props.detailed()}>
              <For each={model.appliedRates}>{(rates) => (
                <box marginTop={1}>
                  <text fg={props.theme().muted} wrapMode="word">{rates.source} · {formatRateTier(rates)} · {countLabel(rates.calls, "call")}</text>
                  {requestRowsList(props.theme(), rateRows(rates), props.pairColumns())}
                </box>
              )}</For>
              <Show when={model.unpricedCalls > 0}>
                <text fg={props.theme().muted} wrapMode="word">Pricing unavailable for {countLabel(model.unpricedCalls, "call")}</text>
              </Show>
            </Show>
          </box>
        )}</For>
      </Show>
    </box>
  );
}