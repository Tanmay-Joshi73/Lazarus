import { useEffect, useRef, useState } from "react";

/**
 * Generic bordered table.
 * When the last column is `actions`, that column is pinned to the right edge
 * (see `table.has-actions` in index.css) so row actions stay reachable when
 * the table is wider than its container.
 */
export const DataTable = ({ columns, rows, rowKey, renderRow, empty }) => {
  const wrapRef = useRef(null);
  const [overflowing, setOverflowing] = useState(false);
  const hasActions = columns?.length > 0 && columns[columns.length - 1].key === "actions";

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;

    const measure = () => setOverflowing(el.scrollWidth > el.clientWidth + 1);
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [rows]);

  if (!rows || rows.length === 0) {
    return empty || null;
  }

  return (
    <div
      ref={wrapRef}
      className={`table-wrap${overflowing ? " is-overflowing" : ""}`}
      role="region"
      aria-label="Data table"
      tabIndex={0}
    >
      <table className={hasActions ? "has-actions" : undefined}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} style={col.align ? { textAlign: col.align } : undefined}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={rowKey ? rowKey(row, idx) : row.id || idx}>{renderRow(row)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
