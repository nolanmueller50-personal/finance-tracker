import { money0 } from '../lib/money.js';

/**
 * One row of a meter list: a name, a bar and a figure.
 * `limit` means going over is bad (spending): the bar turns red and says so in words.
 */
export function Meter({ label, actual, budget, limit = false, href, hideFigure = false }) {
  const ratio = budget > 0 ? actual / budget : 0;
  const over = limit && budget > 0 && actual > budget;
  const width = budget > 0 ? Math.max(0, Math.min(1, ratio)) * 100 : 0;
  const title = budget > 0 ? `${label}: ${money0(actual)} of ${money0(budget)} (${Math.round(ratio * 100)}%)` : `${label}: ${money0(actual)}, no budget set`;
  const Name = href ? 'a' : 'span';

  return (
    <div className={`meter ${over ? 'over' : ''}`} title={title}>
      <Name className="meter-name" {...(href ? { href } : {})}>{label}</Name>
      {!hideFigure && (
        <span className="meter-figure">
          {money0(actual)}
          <span className="muted"> {budget > 0 ? `of ${money0(budget)}` : '· no budget'}</span>
        </span>
      )}
      {budget > 0 && (
        <div className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={Math.max(0, actual)} aria-label={title}>
          <div className="meter-fill" style={{ width: `${width}%` }} />
        </div>
      )}
      {over && <span className="meter-status"><span aria-hidden="true">▲</span> {money0(actual - budget)} over budget</span>}
    </div>
  );
}
