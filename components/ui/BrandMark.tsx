import { cx } from "@/lib/format";

export function BrandMark({ size = 34, className }: { size?: number; className?: string }) {
  return (
    <span className={cx("brand-mark", className)} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none">
        <circle cx="20" cy="20" r="18.25" fill="#FFFFFF" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M7.5 20.6h6.1l2.4-6.7 3.9 13 2.9-8.5 1.8 2.2h7.9"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
