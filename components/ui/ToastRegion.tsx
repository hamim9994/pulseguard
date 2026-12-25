"use client";

import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { useAlertCenter } from "@/components/providers/AlertProvider";

const ICONS = {
  success: CheckCircle2,
  warning: TriangleAlert,
  error: TriangleAlert,
  neutral: Info,
} as const;

export function ToastRegion() {
  const { toasts, dismissToast } = useAlertCenter();
  if (toasts.length === 0) return null;
  return (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.tone];
        return (
          <div key={toast.id} className={`toast toast--${toast.tone}`}>
            <span className="toast__icon" aria-hidden="true">
              <Icon size={17} strokeWidth={1.9} />
            </span>
            <div className="toast__copy">
              <p className="toast__title">{toast.title}</p>
              {toast.detail ? <p className="toast__detail">{toast.detail}</p> : null}
            </div>
            <button
              type="button"
              className="toast__close"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
