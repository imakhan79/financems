/** Route-level skeleton shown while a page's server data loads. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse">
      <span className="sr-only">Loading…</span>
      <div className="mb-6 space-y-2">
        <div className="h-3 w-40 rounded bg-muted" />
        <div className="h-7 w-64 rounded bg-muted" />
        <div className="h-4 w-96 max-w-full rounded bg-muted" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 rounded-xl bg-card ring-1 ring-foreground/10" />
        ))}
      </div>
      <div className="mt-6 h-72 rounded-xl bg-card ring-1 ring-foreground/10" />
    </div>
  )
}
