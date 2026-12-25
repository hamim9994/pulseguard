import {
  BellRing,
  CheckCheck,
  Check,
  HeartPulse,
  ShieldAlert,
  Siren,
  Wifi,
} from "lucide-react";
import { formatRelative } from "@/lib/format";
import type { ActivityItem } from "@/lib/types";

const KIND_ICONS = {
  fall: ShieldAlert,
  heart: HeartPulse,
  oxygen: HeartPulse,
  button: Siren,
  ack: Check,
  resolve: CheckCheck,
  device: Wifi,
} as const;

const TONE_CLASS = {
  success: "activity-icon--success",
  warning: "activity-icon--warning",
  error: "activity-icon--error",
  neutral: "activity-icon--neutral",
} as const;

interface ActivityListProps {
  items: ActivityItem[];
  nowMs: number;
  limit?: number;
}

export function ActivityList({ items, nowMs, limit = 6 }: ActivityListProps) {
  const visible = items.slice(0, limit);
  if (visible.length === 0) {
    return (
      <div className="activity-empty">
        <span className="activity-empty__icon" aria-hidden="true">
          <BellRing size={18} />
        </span>
        <p className="activity-empty__title">No recent activity</p>
        <p className="activity-empty__detail">Device and alert events will show up here as they happen.</p>
      </div>
    );
  }
  return (
    <ul className="activity-list">
      {visible.map((item) => {
        const Icon = KIND_ICONS[item.kind] ?? BellRing;
        return (
          <li key={item.id} className="activity-item">
            <span className={`activity-icon ${TONE_CLASS[item.tone]}`} aria-hidden="true">
              <Icon size={15} strokeWidth={1.9} />
            </span>
            <div className="activity-item__copy">
              <p className="activity-item__title">{item.title}</p>
              <p className="activity-item__detail">{item.detail}</p>
            </div>
            <time className="activity-item__time" dateTime={new Date(item.time).toISOString()}>
              {formatRelative(item.time, nowMs)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}
