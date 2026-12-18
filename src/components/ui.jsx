import { useEffect, useRef } from 'react';
import { CATEGORY_KINDS } from '../lib/finance.js';
import { money } from '../lib/money.js';

/** A category <select> grouped by kind. */
export function CategorySelect({ categories, value, onChange, allowEmpty = true, emptyLabel = 'Needs category', ...rest }) {
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value || null)} {...rest}>
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {CATEGORY_KINDS.map((k) => {
        const list = categories.filter((c) => c.kind === k.value);
        return list.length ? (
          <optgroup key={k.value} label={k.label}>
            {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        ) : null;
      })}
    </select>
  );
}

export function Amount({ value, className = '' }) {
  const n = Number(value);
  return <span className={`amount ${n > 0 ? 'in' : ''} ${className}`}>{n > 0 ? '+' : ''}{money(n)}</span>;
}

export function Modal({ title, onClose, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} onClose={onClose} onCancel={onClose}>
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

export function Notice({ kind = 'info', children, onClose }) {
  if (!children) return null;
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onClose && <button type="button" className="icon-btn" aria-label="Dismiss" onClick={onClose}>✕</button>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}
