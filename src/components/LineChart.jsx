import { useEffect, useRef, useState } from 'react';
import { money0 } from '../lib/money.js';
import { formatDate } from '../lib/dates.js';

const H = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 64 };
const dayNum = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

/**
 * Lines over time with a hover crosshair and tooltip.
 * series: [{ name, color: CSS var, values: [{ date, value }], dashed? }] (all series share the same
 * dates; a null value leaves a gap). formatTitle(index) titles the tooltip (default: the date).
 */
export function LineChart({ series, label, formatTitle }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points = series[0]?.values || [];
  if (points.length < 2) return null;

  const xs = points.map((p) => dayNum(p.date));
  const all = series.flatMap((s) => s.values.map((v) => v.value)).filter((v) => v !== null && v !== undefined);
  if (!all.length) return null;
  const [min, max] = niceRange(Math.min(0, ...all), Math.max(...all));
  const innerW = width - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (d) => PAD.left + ((d - xs[0]) / (xs.at(-1) - xs[0] || 1)) * innerW;
  const y = (v) => PAD.top + (1 - (v - min) / (max - min || 1)) * innerH;
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
  // Year labels on Jan 1, thinned out so they never crowd (about one per 70px).
  const allYears = [];
  for (let yr = +points[0].date.slice(0, 4); yr <= +points.at(-1).date.slice(0, 4); yr++) {
    const d = dayNum(`${yr}-01-01`);
    if (d >= xs[0] && d <= xs.at(-1)) allYears.push(yr);
  }
  const every = Math.max(1, Math.ceil(allYears.length / Math.max(2, Math.floor(innerW / 70))));
  const years = allYears.filter((yr) => yr % every === 0 || every === 1);
  const has = (v) => v !== null && v !== undefined;
  const pathOf = (values) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (!has(v.value)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(xs[i])},${y(v.value)}`;
      pen = true;
    });
    return d;
  };

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    let best = 0;
    xs.forEach((d, i) => { if (Math.abs(x(d) - px) < Math.abs(x(xs[best]) - px)) best = i; });
    setHover(best);
  }

  const hx = hover !== null ? x(xs[hover]) : 0;
  return (
    <div className="chart" ref={wrap}>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
      <svg width={width} height={H} role="img" aria-label={label} onMouseMove={onMove} onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => { const t = e.touches[0]; if (t) onMove({ clientX: t.clientX, currentTarget: e.currentTarget }); }}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="gridline" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis-label" x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{short(t)}</text>
          </g>
        ))}
        {years.map((yr) => {
          const d = dayNum(`${yr}-01-01`);
          return <text key={yr} className="axis-label" x={x(d)} y={H - 8} textAnchor="middle">{yr}</text>;
        })}
        {series.map((s) => (
          <g key={s.name}>
            <path className={`line${s.dashed ? ' dashed' : ''}`} style={{ stroke: s.color }} d={pathOf(s.values)} />
            {!s.dashed && s.values.map((v, i) => has(v.value) && (points.length <= 20 || hover === i) && (
              <circle key={i} className="dot" style={{ fill: s.color }} cx={x(xs[i])} cy={y(v.value)} r={hover === i ? 5 : 3.5} />
            ))}
          </g>
        ))}
        {hover !== null && <line className="crosshair" x1={hx} x2={hx} y1={PAD.top} y2={H - PAD.bottom} />}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: Math.min(hx + 12, width - 190), top: 8 }}>
          <div className="tooltip-title">{formatTitle ? formatTitle(hover) : formatDate(points[hover].date)}</div>
          {series.map((s) => (
            <div key={s.name} className="tooltip-row"><i style={{ background: s.color }} />{s.name}<strong>{has(s.values[hover].value) ? money0(s.values[hover].value) : '–'}</strong></div>
          ))}
        </div>
      )}
    </div>
  );
}

function niceRange(lo, hi) {
  const span = hi - lo || Math.abs(hi) || 1;
  const step = 10 ** Math.floor(Math.log10(span / 4));
  const unit = [1, 2, 2.5, 5, 10].map((m) => m * step).find((u) => span / u <= 4) || step * 10;
  return [Math.floor(lo / unit) * unit, Math.ceil(hi / unit) * unit];
}

function short(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return `$${(n / 1e6).toFixed(a % 1e6 ? 1 : 0)}M`;
  if (a >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}
