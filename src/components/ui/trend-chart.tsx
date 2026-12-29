import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { labelEvery, scaleTicks } from "@/lib/chartScale";

type Series = { name: string; values: number[]; format?: (value: number) => string };

const COLORS = ["hsl(var(--primary))", "hsl(var(--muted-foreground))"];
const plain = (value: number) => value.toLocaleString("en-IN");

/**
 * Numbers over days or hours, drawn without a chart library. Point at it, tap it or use the arrow keys to read one day;
 * a screen reader gets the same numbers as a table. At most two lines, and never two different scales.
 */
export function TrendChart({ caption, labels, series, also = [], kind = "line", height = 240, axisFormat = plain, ticks: fixedTicks, bare = false }: {
  /** Says what the numbers are. Read out, not shown. */
  caption: string;
  labels: string[];
  series: Series[];
  /** More numbers for the same days, shown on pointing and in the table but not drawn. */
  also?: Series[];
  kind?: "line" | "area" | "columns";
  height?: number;
  axisFormat?: (value: number) => string;
  /** Use these steps instead of 0 up to the largest value. */
  ticks?: number[];
  /** Only the shape, for a small card. */
  bare?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const count = labels.length;
  const ticks = fixedTicks ?? scaleTicks(Math.max(0, ...series.flatMap((one) => one.values)));
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const left = bare ? 4 : Math.max(...ticks.map((tick) => axisFormat(tick).length)) * 7 + 12;
  const right = bare ? 4 : 12;
  const top = 8;
  const bottom = bare ? 4 : 26;
  const plotWidth = Math.max(0, width - left - right);
  const plotHeight = height - top - bottom;
  const slot = count > 0 ? plotWidth / count : 0;
  const x = (index: number) => kind === "columns" ? left + slot * (index + 0.5) : left + (count < 2 ? plotWidth / 2 : (plotWidth * index) / (count - 1));
  const y = (value: number) => top + plotHeight * (1 - (Math.min(high, Math.max(low, value)) - low) / (high - low || 1));
  const every = labelEvery(count, plotWidth, 60);
  const shown = at !== null && at < count ? at : null;

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const inside = event.clientX - event.currentTarget.getBoundingClientRect().left - left;
    const index = kind === "columns" ? Math.floor(inside / slot) : Math.round((inside / (plotWidth || 1)) * (count - 1));
    setAt(Math.min(count - 1, Math.max(0, index)));
  };
  const keys = (event: KeyboardEvent) => {
    const next = { ArrowRight: at === null ? 0 : at + 1, ArrowLeft: at === null ? count - 1 : at - 1, Home: 0, End: count - 1 }[event.key];
    if (event.key === "Escape") setAt(null);
    if (next === undefined) return;
    event.preventDefault();
    setAt(Math.min(count - 1, Math.max(0, next)));
  };
  const all = [...series, ...also];

  return (
    <div>
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden="true">
          {series.map((one, index) => (
            <li key={one.name} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full" style={{ background: COLORS[index] }} />{one.name}</li>
          ))}
        </ul>
      )}
      <div
        ref={box} data-chart={kind} role="group" tabIndex={0} aria-label={`${caption}. Use the arrow keys to read one at a time.`}
        className="relative rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ height, touchAction: "pan-y" }}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={keys}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true" className="block">
            {!bare && ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-xs">{axisFormat(tick)}</text>
              </g>
            ))}
            {!bare && labels.map((label, index) => index % every === 0 && (
              <text key={index} x={x(index)} y={height - 8} textAnchor={kind !== "columns" && index === 0 && count > 1 ? "start" : kind !== "columns" && index === count - 1 && count > 1 ? "end" : "middle"} className="fill-muted-foreground text-xs">{label}</text>
            ))}
            {shown !== null && (kind === "columns"
              ? <rect x={left + slot * shown} y={top} width={slot} height={plotHeight} fill="hsl(var(--muted))" fillOpacity={0.6} />
              : <line x1={x(shown)} x2={x(shown)} y1={top} y2={top + plotHeight} stroke="hsl(var(--border))" />)}
            {kind === "columns" ? series[0].values.map((value, index) => {
              if (value <= 0) return null;
              const barWidth = Math.max(1, Math.min(28, slot - 2));
              const tall = Math.max(2, top + plotHeight - y(value));
              const round = Math.min(4, barWidth / 2, tall);
              const from = x(index) - barWidth / 2;
              const base = top + plotHeight;
              return <path key={index} fill={COLORS[0]} d={`M${from},${base}v${-(tall - round)}q0,${-round} ${round},${-round}h${barWidth - 2 * round}q${round},0 ${round},${round}v${tall - round}z`} />;
            }) : [...series.entries()].reverse().map(([number, one]) => {
              const line = one.values.map((value, index) => `${index ? "L" : "M"}${x(index)},${y(value)}`).join("");
              return (
                <g key={one.name}>
                  {kind === "area" && count > 1 && <path d={`${line}L${x(count - 1)},${top + plotHeight}L${x(0)},${top + plotHeight}Z`} fill={COLORS[number]} fillOpacity={0.12} />}
                  <path data-line d={line} fill="none" stroke={COLORS[number]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {one.values.map((value, index) => (count <= 16 && !bare || count === 1 || shown === index) && (
                    <circle key={index} cx={x(index)} cy={y(value)} r={shown === index ? 5 : 4} fill={COLORS[number]} stroke="hsl(var(--card))" strokeWidth={2} />
                  ))}
                </g>
              );
            })}
          </svg>
        )}
        {shown !== null && (
          <div aria-hidden="true" className="pointer-events-none absolute top-0 z-10 w-max max-w-[70%] rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
            style={x(shown) > width / 2 ? { right: width - x(shown) + 10 } : { left: x(shown) + 10 }}>
            <p className="font-medium">{labels[shown]}</p>
            {all.map((one) => <p key={one.name} className="text-muted-foreground">{one.name}: <span className="font-medium text-popover-foreground">{(one.format ?? plain)(one.values[shown])}</span></p>)}
          </div>
        )}
        <p className="sr-only" aria-live="polite">{shown !== null && `${labels[shown]}: ${all.map((one) => `${one.name} ${(one.format ?? plain)(one.values[shown])}`).join(", ")}`}</p>
      </div>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead><tr><th scope="col">When</th>{all.map((one) => <th key={one.name} scope="col">{one.name}</th>)}</tr></thead>
          <tbody>{labels.map((label, index) => <tr key={index}><td>{label}</td>{all.map((one) => <td key={one.name}>{(one.format ?? plain)(one.values[index])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
