import type { Metadata } from "next";
import { OverviewClient } from "@/components/dashboard/OverviewClient";

export const metadata: Metadata = { title: "Overview" };
export const dynamic = "force-dynamic";

export default function DashboardPage() {
  return <OverviewClient initialNowMs={Date.now()} />;
}
