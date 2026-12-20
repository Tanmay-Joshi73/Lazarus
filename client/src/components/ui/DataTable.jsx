export const DataTable = ({ columns, rows, rowKey, renderRow, empty }) => {
  if (!rows || rows.length === 0) {
    return empty || null;
  }

  return (
    <div className="table-wrap" role="region" aria-label="Data table" tabIndex={0}>
      <table>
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

