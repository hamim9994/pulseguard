import type { Metadata } from "next";
import { AlertsClient } from "@/components/dashboard/AlertsClient";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

export default function AlertsPage() {
  return <AlertsClient initialNowMs={Date.now()} />;
}
