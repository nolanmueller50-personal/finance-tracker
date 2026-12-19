import { useState } from 'react';
import { money, money0 } from '../lib/money.js';

const SIZE = 220;
const pct = (share) => (share > 0 && share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);
const R = 100;
const INNER = 62;

/** One ring slice from angle a0 to a1 (radians, 0 = 12 o'clock, clockwise). */
function arc(a0, a1) {
  const pt = (r, a) => [SIZE / 2 + r * Math.sin(a), SIZE / 2 - r * Math.cos(a)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(R, a0);
  const [x1, y1] = pt(R, a1);
  const [x2, y2] = pt(INNER, a1);
  const [x3, y3] = pt(INNER, a0);
  return `M${x0},${y0}A${R},${R} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${INNER},${INNER} 0 ${large} 0 ${x3},${y3}Z`;
}

/**
 * A donut of parts of a whole, with a legend that lists every amount and share (so colour is
 * never the only key). slices: [{ name, value, color }] (values above zero); centre: { label, value }.
 */
export function DonutChart({ slices, centre, label }) {
  const [hover, setHover] = useState(null);
  const total = slices.reduce((t, s) => t + s.value, 0);
  if (!(total > 0)) return null;
  let at = 0;
  const parts = slices.map((s) => {
    const a0 = (at / total) * 2 * Math.PI;
    at += s.value;
    const a1 = (at / total) * 2 * Math.PI;
    return { ...s, a0, a1, share: s.value / total };
  });
  const shown = hover !== null ? parts[hover] : null;

  return (
    <div className="donut">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {parts.map((p, i) => (
          // A full circle can't be drawn as one arc: split it in two.
          (p.a1 - p.a0 >= 2 * Math.PI - 1e-9 ? [[p.a0, p.a0 + Math.PI], [p.a0 + Math.PI, p.a1]] : [[p.a0, p.a1]]).map(([a, b], j) => (
            <path key={`${i}-${j}`} d={arc(a, b)} className={`donut-slice${hover === i ? ' on' : ''}`} style={{ fill: p.color }}
              onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)} />
          ))
        ))}
        <text x={SIZE / 2} y={SIZE / 2 - 8} textAnchor="middle" className="donut-centre-label">{shown ? shown.name : centre.label}</text>
        <text x={SIZE / 2} y={SIZE / 2 + 16} textAnchor="middle" className="donut-centre-value">
          {shown ? pct(shown.share) : money0(centre.value)}
        </text>
      </svg>
      <ul className="donut-legend">
        {parts.map((p, i) => (
          <li key={p.name} className={hover === i ? 'on' : ''} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: p.color }} />
            <span className="donut-name">{p.name}</span>
            <span className="donut-value">{money(p.value)}</span>
            <span className="donut-share">{pct(p.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
