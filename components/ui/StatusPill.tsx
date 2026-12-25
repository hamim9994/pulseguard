import { cx } from "@/lib/format";
import type { AlertStatus } from "@/lib/types";

const STATUS_COPY: Record<AlertStatus, string> = {
  active: "Active",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

const STATUS_TONE: Record<AlertStatus, "error" | "warning" | "success"> = {
  active: "error",
  acknowledged: "warning",
  resolved: "success",
};

export function StatusPill({ status, className }: { status: AlertStatus; className?: string }) {
  return (
    <span className={cx("pill", `pill--${STATUS_TONE[status]}`, className)}>
      <span className="pill__dot" aria-hidden="true" />
      {STATUS_COPY[status]}
    </span>
  );
}

export function Pill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "success" | "warning" | "error" | "neutral" | "ink";
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cx("pill", `pill--${tone}`, className)}>{children}</span>;
}
