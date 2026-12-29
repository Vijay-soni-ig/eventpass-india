/** Small bars side by side, one for each day or month. The numbers are read out as one sentence. */
export function ColumnBars({ rows, label, summary }: { rows: Array<{ name: string; value: number; text: string }>; label: string; summary?: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div>
      {summary && <p className="text-sm text-muted-foreground">{summary}</p>}
      <div className="mt-4 flex h-28 items-end gap-1" role="img" aria-label={label}>
        {rows.map((row) => (
          <div key={row.name} className="flex h-full flex-1 flex-col justify-end" title={`${row.name}: ${row.text}`}>
            <div className="rounded-t bg-primary/70" style={{ height: row.value > 0 ? `${Math.max(6, (row.value / max) * 100)}%` : "2px" }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>{rows[0].name}</span><span>{rows[rows.length - 1].name}</span></div>
    </div>
  );
}
