import type { UsageDay } from "../../api/generated";
import { finite, formatCount } from "../chat/usage-format";

export const KIND_ORDER = ["chat", "automation", "capture", "summary", "other"] as const;
export type WorkKind = (typeof KIND_ORDER)[number];

export const KIND_LABELS: Record<WorkKind, string> = {
  chat: "Chat",
  automation: "Automations",
  capture: "Captures",
  summary: "Summaries",
  other: "Other",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dayLabel(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  if (!month || !day) return iso;
  return `${day} ${MONTHS[month - 1] ?? ""}`.trim();
}

function compactNumber(value: number): string {
  if (value >= 999_500) {
    const n = value / 1_000_000;
    return `${n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    const n = value / 1_000;
    return `${n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return formatCount(value);
}

function formatAxisUsd(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.1) return `$${Number(value.toPrecision(2))}`;
  if (value < 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(2).replace(/\.00$/, "")}`;
}

function niceMax(value: number): number {
  if (!(value > 0)) return 0;
  const exponent = Math.floor(Math.log10(value));
  const scale = 10 ** exponent;
  const fraction = value / scale;
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const step = steps.find((candidate) => fraction <= candidate) ?? 10;
  return step * scale;
}

type XLabel = { index: number; x: number; anchor: "start" | "middle" | "end" };

function xLabels(count: number, left: number, right: number): XLabel[] {
  if (count <= 0) return [];
  if (count === 1) return [{ index: 0, x: (left + right) / 2, anchor: "middle" }];
  const indices = [...new Set([0, Math.floor((count - 1) / 2), count - 1])].sort((a, b) => a - b);
  return indices.map((index) => {
    const anchor = index === 0 ? "start" : index === count - 1 ? "end" : "middle";
    const x = index === 0 ? left : index === count - 1 ? right : (left + right) / 2;
    return { index, x, anchor };
  });
}

function tokensFor(day: UsageDay, kind: WorkKind): number {
  return day.by_kind?.find((entry) => entry.kind === kind)?.tokens ?? 0;
}

export function CostLineChart({ daily }: { daily: UsageDay[] }) {
  const width = 640;
  const height = 210;
  const left = 54;
  const right = 14;
  const top = 14;
  const bottom = 30;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const base = top + plotH;

  const priced = daily
    .map((day, index) => ({ index, date: day.date, cost: finite(day.cost_usd) }))
    .filter((point): point is { index: number; date: string; cost: number } => point.cost !== null);
  const maxCost = priced.reduce((max, point) => Math.max(max, point.cost), 0);
  const yMax = niceMax(maxCost);
  const yScale = yMax > 0 ? plotH / yMax : 0;
  const xFor = (index: number) =>
    daily.length <= 1 ? left + plotW / 2 : left + (index / (daily.length - 1)) * plotW;
  const yFor = (cost: number) => base - cost * yScale;

  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  for (const [index, day] of daily.entries()) {
    const cost = finite(day.cost_usd);
    if (cost === null) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    current.push({ x: xFor(index), y: yFor(cost) });
  }
  if (current.length > 0) segments.push(current);

  const labels = xLabels(daily.length, left, left + plotW);
  const ticks = yMax > 0 ? [0, 0.5, 1] : [];
  const firstDay = daily[0]?.date;
  const lastDay = daily[daily.length - 1]?.date;
  const showRange = firstDay === undefined || lastDay === undefined || firstDay !== lastDay;
  const aria =
    priced.length === 0
      ? "Estimated cost per day: no priced runs in this range"
      : showRange
        ? `Estimated cost per day from ${dayLabel(firstDay ?? "")} to ${dayLabel(lastDay ?? "")}`
        : `Estimated cost per day on ${dayLabel(firstDay ?? "")}`;

  return (
    <div className="usage-chart-wrap">
      <svg
        className="usage-chart-svg usage-chart-cost"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={aria}
      >
        {ticks.map((fraction) => {
          const y = base - fraction * plotH;
          return (
            <g key={fraction}>
              <line className="usage-chart-grid" x1={left} x2={left + plotW} y1={y} y2={y} />
              <text className="usage-chart-axis" x={left - 8} y={y + 4} textAnchor="end">
                {formatAxisUsd(fraction * yMax)}
              </text>
            </g>
          );
        })}
        {segments.map((segment) => {
          if (segment.length === 1) return null;
          const first = segment[0];
          const last = segment[segment.length - 1];
          if (!first || !last) return null;
          const line = segment
            .map((point, pointIndex) => `${pointIndex === 0 ? "M" : "L"}${point.x} ${point.y}`)
            .join(" ");
          const area = `${line} L${last.x} ${base} L${first.x} ${base} Z`;
          return (
            <g key={`${first.x}-${last.x}`}>
              <path className="usage-chart-area" d={area} />
              <path className="usage-chart-line" d={line} />
            </g>
          );
        })}
        {priced.map((point) => (
          <circle
            key={`${point.date}-${point.index}`}
            className="usage-chart-dot"
            cx={xFor(point.index)}
            cy={yFor(point.cost)}
            r={3}
          />
        ))}
        {labels.map((label) => (
          <text
            key={label.index}
            className="usage-chart-axis"
            x={label.x}
            y={height - 8}
            textAnchor={label.anchor}
          >
            {dayLabel(daily[label.index]?.date ?? "")}
          </text>
        ))}
        {priced.length === 0 && (
          <text
            className="usage-chart-empty"
            x={left + plotW / 2}
            y={top + plotH / 2}
            textAnchor="middle"
          >
            No priced runs in this range
          </text>
        )}
      </svg>
      <p className="muted sm usage-chart-note">
        Days whose cost is unknown or from before cost tracking are left out, never drawn as $0.
      </p>
    </div>
  );
}

export function KindBarChart({ daily }: { daily: UsageDay[] }) {
  const width = 640;
  const height = 220;
  const left = 44;
  const right = 12;
  const top = 14;
  const bottom = 28;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const base = top + plotH;

  const maxTokens = daily.reduce(
    (max, day) =>
      Math.max(
        max,
        KIND_ORDER.reduce((sum, kind) => sum + tokensFor(day, kind), 0),
      ),
    0,
  );
  const yMax = niceMax(maxTokens);
  const slot = plotW / Math.max(1, daily.length);
  const barWidth = Math.min(18, Math.max(1, slot * 0.66));
  const labelIndices = [
    ...new Set([0, Math.floor((daily.length - 1) / 2), daily.length - 1]),
  ].filter((index) => index >= 0);

  const lastWithTokens = [...daily]
    .reverse()
    .find((day) => KIND_ORDER.some((kind) => tokensFor(day, kind) > 0));
  const direct = lastWithTokens
    ? KIND_ORDER.map((kind) => {
        const tokens = tokensFor(lastWithTokens, kind);
        return tokens > 0 ? `${KIND_LABELS[kind].toLowerCase()} ${compactNumber(tokens)}` : null;
      })
        .filter((part): part is string => part !== null)
        .join(", ")
    : null;

  const firstDay = daily[0]?.date;
  const lastDay = daily[daily.length - 1]?.date;
  const showRange = firstDay === undefined || lastDay === undefined || firstDay !== lastDay;
  const aria = showRange
    ? `Tokens by kind of work per day from ${dayLabel(firstDay ?? "")} to ${dayLabel(lastDay ?? "")}`
    : `Tokens by kind of work per day on ${dayLabel(firstDay ?? "")}`;

  return (
    <div className="usage-chart-wrap">
      <ul className="usage-legend" aria-label="Kind of work legend">
        {KIND_ORDER.map((kind) => (
          <li key={kind}>
            <span className={`usage-swatch usage-kind-${kind}`} aria-hidden="true" />
            {KIND_LABELS[kind]}
          </li>
        ))}
      </ul>
      <svg
        className="usage-chart-svg usage-chart-kinds"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={aria}
      >
        {(yMax > 0 ? [0, 0.5, 1] : [0]).map((fraction) => {
          const y = base - fraction * plotH;
          return (
            <g key={fraction}>
              <line className="usage-chart-grid" x1={left} x2={left + plotW} y1={y} y2={y} />
              <text className="usage-chart-axis" x={left - 8} y={y + 4} textAnchor="end">
                {compactNumber(fraction * yMax)}
              </text>
            </g>
          );
        })}
        {daily.map((day, index) => {
          const x = left + index * slot + (slot - barWidth) / 2;
          let y = base;
          return (
            <g key={day.date} className="usage-bar-day" data-date={day.date}>
              {KIND_ORDER.map((kind) => {
                const tokens = tokensFor(day, kind);
                if (tokens <= 0 || yMax <= 0) return null;
                const barHeight = (tokens / yMax) * plotH;
                y -= barHeight;
                return (
                  <rect
                    key={kind}
                    className={`usage-bar-seg usage-kind-${kind}`}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={Math.max(barHeight, 0.5)}
                    rx={Math.min(2, barWidth / 4)}
                  />
                );
              })}
            </g>
          );
        })}
        {labelIndices.map((index) => (
          <text
            key={index}
            className="usage-chart-axis"
            x={left + index * slot + slot / 2}
            y={height - 8}
            textAnchor="middle"
          >
            {dayLabel(daily[index]?.date ?? "")}
          </text>
        ))}
      </svg>
      <p className="muted sm usage-chart-direct">
        {direct
          ? `${dayLabel(lastWithTokens?.date ?? "")}: ${direct}`
          : "No finished runs in this range."}
      </p>
    </div>
  );
}
