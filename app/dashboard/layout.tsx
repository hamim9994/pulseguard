import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AlertProvider } from "@/components/providers/AlertProvider";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { hasDatabase } from "@/db/index";
import { getAdminSession } from "@/lib/auth";
import { isLiveMode } from "@/lib/server/env";
import { deviceRowToSettings, ensureDeviceRow } from "@/lib/server/store";
import type { DeviceSettings } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  let device: DeviceSettings | undefined;

  // Live mode with PostgreSQL requires a caregiver session and loads the real
  // device settings. Demo mode (and live mode without DATABASE_URL) stays open.
  if (isLiveMode() && hasDatabase()) {
    const session = await getAdminSession();
    if (!session) redirect("/login");
    try {
      device = deviceRowToSettings(await ensureDeviceRow());
    } catch (error) {
      console.warn("[pulseguard] Could not load device settings for the dashboard layout:", error instanceof Error ? error.message : error);
    }
  }

  return (
    <AlertProvider initialNowMs={Date.now()} device={device}>
      <DashboardShell>{children}</DashboardShell>
    </AlertProvider>
  );
}
