import type { DashboardRange } from "../leetcode/dashboardService";

const RANGES: { value: DashboardRange; label: string }[] = [
  { value: "week", label: "This week" },
  { value: "30d", label: "Last 30 days" },
];

// "This week | Last 30 days" pill. Each dashboard card has its own, so a
// toggle only ever changes the card it sits in. aria-pressed tells screen
// readers which one is selected.
export default function RangeToggle({
  value,
  onChange,
}: {
  value: DashboardRange;
  onChange: (range: DashboardRange) => void;
}) {
  return (
    <div className="range-toggle" role="group" aria-label="Time range">
      {RANGES.map((r) => (
        <button
          key={r.value}
          type="button"
          className="range-toggle-option"
          aria-pressed={value === r.value}
          onClick={() => onChange(r.value)}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}
