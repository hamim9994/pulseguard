import { cx } from "@/lib/format";

interface AvatarProps {
  initials: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  title?: string;
}

export function Avatar({ initials, size = "md", className, title }: AvatarProps) {
  return (
    <span
      className={cx("avatar", `avatar--${size}`, className)}
      title={title}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {initials}
    </span>
  );
}
