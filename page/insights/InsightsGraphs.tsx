// The Graphs tab of Insights (docs/insights-design.md): the board over time. Hovering a graph says the
// numbers; a group, a pipeline or an answer opens it.
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { DAY, howLong, median, moment, monthDay, movedLately, niceStep, pieSlices, ringPaths, shorten, sparkPoints, spread, timeTicks } from "./graphs";
import type { InsightsHistory, Slices } from "./insightsApi";

interface Tip { x: number; y: number; text: string }
type SetTip = (tip: Tip | null) => void;
const over = (tip: SetTip, text: string) => ({
  onMouseMove: (e: MouseEvent) => tip({ x: e.clientX, y: e.clientY, text }),
  onMouseLeave: () => tip(null),
});

export interface InsightsGraphsProps {
  data: InsightsHistory;
  onOpenPipeline: (id: string) => void;
  onOpenDecision: (id: string) => void;
  onOpenGroup: (id: string) => void;
}

export function InsightsGraphs({ data, onOpenPipeline, onOpenDecision, onOpenGroup }: InsightsGraphsProps) {
  const [tip, setTip] = useState<Tip | null>(null);
  const half = median(data.answers.map((a) => a.ms));
  // A group has one colour: the one it has in the pie.
  const tone = new Map(pieSlices(data.groups).map((s) => [s.id, s.tone]));
  const open = (data.total.at(-1) ?? 0) - (data.done.at(-1) ?? 0);
  return (
    <div className="comp-task-insights__graphs">
      <Graph wide title="Total and done" note={`${open} open between them`}>
        <Lines data={data} height={240} tip={setTip} fill
          series={[{ title: "Total", values: data.total, tone: "var(--insights-s0)" }, { title: "Done", values: data.done, tone: "var(--insights-s2)" }]} />
      </Graph>
      <Graph title="Where the work went"><Pie slices={data.groups} unit="updates" tip={setTip} onOpen={onOpenGroup} /></Graph>
      <Graph title="Who asked you most"><Pie slices={data.askers} unit="questions" tip={setTip} /></Graph>
      <Graph title="Who worked most"><Pie slices={data.agents} unit="updates" tip={setTip} /></Graph>
      <div className="comp-task-insights__pair">
        <Graph title="Race: tickets done">
          {data.race.length > 0
            ? <Lines data={data} height={210} tip={setTip} series={data.race.map((g) => ({ title: g.title, values: g.done, tone: tone.get(g.id) ?? "var(--insights-other)" }))} />
            : <Nothing />}
        </Graph>
        <Graph title="Your answers" note={half === null ? undefined : `${data.answers.length}, half within ${howLong(half)}`}>
          {data.answers.length > 0 ? <Answers data={data} height={210} tip={setTip} onOpen={onOpenDecision} /> : <Nothing />}
        </Graph>
      </div>
      {data.pipelines.length > 0 && (
        <Graph wide title="Pipelines" note="gray: no step passed in 24 hours">
          <div className="comp-task-insights__sparks">
            {data.pipelines.map((p) => <Spark key={p.id} pipeline={p} data={data} onOpen={() => onOpenPipeline(p.id)} />)}
          </div>
        </Graph>
      )}
      <Graph wide title="When work happens"><Heat days={data.hours} tip={setTip} /></Graph>
      {tip && <div className="comp-task-insights__tip" role="tooltip" style={{ left: Math.max(8, Math.min(tip.x + 12, window.innerWidth - 240)), top: tip.y + 14 }}>{tip.text}</div>}
    </div>
  );
}

const Nothing = () => <div className="comp-task-insights__note">Nothing in this time.</div>;

function Graph({ title, note, wide, children }: { title: string; note?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`comp-task-insights__graph${wide ? " comp-task-insights__graph--wide" : ""}`}>
      <h2 className="comp-task-insights__heading">{title}{note && <span className="comp-task-insights__note">{note}</span>}</h2>
      {children}
    </section>
  );
}

/** The width a graph is drawn at. */
function useWidth(start: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(start);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

const TOP = 10, BOTTOM = 24, LEFT = 38;

function TimeAxis({ from, to, x, height }: { from: number; to: number; x(at: number): number; height: number }) {
  return <>{timeTicks(from, to).map((t) => <text key={t.at} x={x(t.at)} y={height - 4} textAnchor={x(t.at) < LEFT + 20 ? "start" : "middle"}>{t.label}</text>)}</>;
}

interface Series { title: string; values: number[]; tone: string }

function Lines({ data, series, height, fill, tip }: { data: InsightsHistory; series: Series[]; height: number; fill?: boolean; tip: SetTip }) {
  const { ref, width } = useWidth(720);
  const [at, setAt] = useState<number | null>(null);
  const names = Math.min(190, width * 0.36), right = LEFT + Math.max(40, width - LEFT - names), floor = height - BOTTOM;
  const max = Math.max(1, ...series.flatMap((s) => s.values)), step = niceStep(max);
  const x = (t: number) => LEFT + ((t - data.from) / Math.max(1, data.to - data.from)) * (right - LEFT);
  const y = (v: number) => floor - (v / max) * (floor - TOP);
  const path = (values: number[]) => values.map((v, i) => `${i ? "L" : "M"}${x(data.points[i]).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const last = series.map((s) => s.values.at(-1) ?? 0);
  const labels = spread(last.map(y), 17);
  const move = (e: MouseEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const t = data.from + ((e.clientX - box.left) / Math.max(1, box.width)) * (data.to - data.from);
    const i = data.points.reduce((best, p, k) => (Math.abs(p - t) < Math.abs(data.points[best] - t) ? k : best), 0);
    setAt(i);
    tip({ x: e.clientX, y: e.clientY, text: [moment(data.points[i]), ...series.map((s) => `${s.title}: ${s.values[i]}`), ...(fill ? [`Open: ${series[0].values[i] - series[1].values[i]}`] : [])].join("\n") });
  };
  return (
    <div ref={ref}>
      <svg className="comp-task-insights__svg" width={width} height={height} role="img" aria-label={series.map((s, i) => `${s.title}: ${last[i]}`).join(", ")}>
        {Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}><line className="comp-task-insights__grid" x1={LEFT} x2={right} y1={y(v)} y2={y(v)} /><text x={LEFT - 7} y={y(v) + 4} textAnchor="end">{v}</text></g>
        ))}
        <TimeAxis from={data.from} to={data.to} x={x} height={height} />
        {fill && <path d={`${path(series[0].values)}${data.points.map((p, i) => `L${x(p).toFixed(1)} ${y(series[1].values[i]).toFixed(1)}`).reverse().join("")}Z`} style={{ fill: series[0].tone, opacity: 0.1 }} />}
        {series.map((s, i) => (
          <g key={s.title + i}>
            <path className="comp-task-insights__line" d={path(s.values)} style={{ stroke: s.tone }} />
            <circle cx={right} cy={y(last[i])} r={4} style={{ fill: s.tone, stroke: "var(--background)", strokeWidth: 2 }} />
            <text x={right + 10} y={labels[i] + 4}><tspan className="comp-task-insights__strong" style={{ fill: "var(--foreground)", fontWeight: 600 }}>{last[i]}</tspan> {shorten(s.title, names - 48)}</text>
          </g>
        ))}
        {at !== null && <line x1={x(data.points[at])} x2={x(data.points[at])} y1={TOP} y2={floor} style={{ stroke: "var(--muted-foreground)" }} />}
        <rect x={LEFT} y={0} width={right - LEFT} height={floor} fill="transparent" onMouseMove={move} onMouseLeave={() => { setAt(null); tip(null); }} />
      </svg>
    </div>
  );
}

function Pie({ slices, unit, tip, onOpen }: { slices: Slices; unit: string; tip: SetTip; onOpen?(id: string): void }) {
  const list = pieSlices(slices), paths = ringPaths(list.map((s) => s.count), 62, 39);
  if (list.length === 0) return <Nothing />;
  return (
    <div className="comp-task-insights__pie">
      <svg className="comp-task-insights__svg" width={124} height={124} role="img" aria-label={list.map((s) => `${s.title}: ${s.percent}%`).join(", ")}>
        {list.map((s, i) => <path key={s.id ?? "other"} className="comp-task-insights__slice" d={paths[i]} style={{ fill: s.tone }} {...over(tip, `${s.title}\n${s.count} ${unit}, ${s.percent}%`)} />)}
        <text className="comp-task-insights__strong" x={62} y={63} textAnchor="middle" style={{ fontSize: 18 }}>{slices.total.toLocaleString("en-US")}</text>
        <text x={62} y={79} textAnchor="middle">{unit}</text>
      </svg>
      <div className="comp-task-insights__names">
        {list.map((s) => {
          const inside = <><span className="comp-task-insights__swatch" style={{ background: s.tone }} /><span className="comp-task-insights__name-text">{s.title}</span><span className="comp-task-insights__share">{s.percent}%</span></>;
          const id = s.id;
          return onOpen && id
            ? <button key={id} type="button" className="comp-task-insights__name" title={s.title} data-rp-id={id} data-rp-type="task.group" data-rp-label={s.title} onClick={() => onOpen(id)}>{inside}</button>
            : <div key={id ?? "other"} className="comp-task-insights__name" title={s.title}>{inside}</div>;
        })}
      </div>
    </div>
  );
}

const MIN = 60_000;
/** Answers take a minute or half a day: a scale of factors, so both can be read. */
const MARKS: [number, string][] = [[MIN, "1m"], [10 * MIN, "10m"], [60 * MIN, "1h"], [8 * 60 * MIN, "8h"], [3 * DAY, "3d"]];

function Answers({ data, height, tip, onOpen }: { data: InsightsHistory; height: number; tip: SetTip; onOpen(id: string): void }) {
  const { ref, width } = useWidth(480);
  const right = Math.max(LEFT + 40, width - 10), floor = height - BOTTOM;
  const low = MIN / 2, high = Math.max(60 * MIN, ...data.answers.map((a) => a.ms)) * 1.2;
  const x = (t: number) => LEFT + ((t - data.from) / Math.max(1, data.to - data.from)) * (right - LEFT);
  const y = (ms: number) => floor - (Math.log(Math.max(low, ms) / low) / Math.log(high / low)) * (floor - TOP);
  return (
    <div ref={ref}>
      <svg className="comp-task-insights__svg" width={width} height={height} role="img" aria-label={`${data.answers.length} answers and how long each took`}>
        {MARKS.filter(([ms]) => ms <= high).map(([ms, label]) => (
          <g key={ms}><line className="comp-task-insights__grid" x1={LEFT} x2={right} y1={y(ms)} y2={y(ms)} /><text x={LEFT - 7} y={y(ms) + 4} textAnchor="end">{label}</text></g>
        ))}
        <TimeAxis from={data.from} to={data.to} x={x} height={height} />
        {data.answers.map((a) => (
          <circle key={a.id} className="comp-task-insights__dot" data-rp-id={a.id} data-rp-type="task.decision" data-rp-label={a.question} cx={x(a.at)} cy={y(a.ms)} r={4.5} style={{ fill: "var(--insights-s0)", fillOpacity: 0.75, stroke: "var(--background)" }}
            onClick={() => onOpen(a.id)} {...over(tip, `${a.question}\n${a.who}\n${howLong(a.ms)}, ${moment(a.at)}`)} />
        ))}
      </svg>
    </div>
  );
}

function Spark({ pipeline: p, data, onOpen }: { pipeline: InsightsHistory["pipelines"][number]; data: InsightsHistory; onOpen(): void }) {
  const { ref, width } = useWidth(230);
  const w = Math.max(20, width - 6), x = (t: number) => 1 + ((t - data.from) / Math.max(1, data.to - data.from)) * (w - 5);
  const y = (n: number) => 36 - (n / Math.max(1, p.total)) * 32;
  const points = sparkPoints(p, data.from, data.to), tone = movedLately(p, data.to) ? "var(--insights-s0)" : "var(--insights-other)";
  const path = points.map(([t, n], i) => (i ? `H${x(t).toFixed(1)}V${y(n).toFixed(1)}` : `M${x(t).toFixed(1)} ${y(n).toFixed(1)}`)).join("");
  return (
    <button type="button" className="comp-task-insights__spark" onClick={onOpen} title={p.title} data-rp-id={p.id} data-rp-type="task.pipeline" data-rp-label={p.title}>
      <span className="comp-task-insights__name"><span className="comp-task-insights__name-text">{p.title}</span><span className="comp-task-insights__share">{p.passed}/{p.total}</span></span>
      <div ref={ref}>
        <svg className="comp-task-insights__svg" width={w} height={40} aria-hidden>
          <line className="comp-task-insights__grid" x1={0} x2={w} y1={4} y2={4} /><line className="comp-task-insights__grid" x1={0} x2={w} y1={36} y2={36} />
          <path className="comp-task-insights__line" d={path} style={{ stroke: tone }} /><circle cx={x(data.to)} cy={y(p.passed)} r={4} style={{ fill: tone }} />
        </svg>
      </div>
    </button>
  );
}

function Heat({ days, tip }: { days: InsightsHistory["hours"]; tip: SetTip }) {
  const max = Math.max(1, ...days.flatMap((d) => d.hours));
  // The square root: a normal hour is seen beside a very busy one.
  const tone = (n: number) => (n ? `color-mix(in srgb, var(--insights-s0) ${Math.round(16 + 84 * Math.sqrt(n / max))}%, var(--background))` : "color-mix(in srgb, var(--foreground) 5%, var(--background))");
  return (
    <div className="comp-task-insights__heat">
      {days.map((d) => {
        const day = monthDay(new Date(`${d.date}T12:00:00`));
        return [
          <span key={d.date}>{day}</span>,
          ...d.hours.map((n, h) => <span key={`${d.date}-${h}`} className="comp-task-insights__cell" style={{ background: tone(n) }} {...over(tip, `${day}, ${h}:00\n${n} ${n === 1 ? "update" : "updates"}`)} />),
        ];
      })}
      <span />
      {Array.from({ length: 24 }, (_, h) => <span key={h} className="comp-task-insights__hour">{h % 4 === 0 ? `${h}:00` : ""}</span>)}
    </div>
  );
}
