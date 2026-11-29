type Status = "online" | "offline" | "error" | "unknown";

const STATUS_STYLES: Record<Status, string> = {
  online: "bg-[color-mix(in_srgb,var(--ok)_14%,white)] text-[var(--ok)] border-[color-mix(in_srgb,var(--ok)_30%,white)]",
  offline: "bg-[color-mix(in_srgb,var(--ink-muted)_12%,white)] text-[var(--ink-muted)] border-[color-mix(in_srgb,var(--ink-muted)_25%,white)]",
  error: "bg-[color-mix(in_srgb,var(--danger)_12%,white)] text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_25%,white)]",
  unknown: "bg-[color-mix(in_srgb,var(--warn)_12%,white)] text-[var(--warn)] border-[color-mix(in_srgb,var(--warn)_25%,white)]",
};

export function StatusBadge({ status, label }: { status: Status; label?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${STATUS_STYLES[status]}`}
      role="status"
      aria-live="polite"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {label ?? status}
    </span>
  );
}
