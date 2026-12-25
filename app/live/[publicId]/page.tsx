import type { Metadata } from "next";
import { AlertProvider } from "@/components/providers/AlertProvider";
import { PublicLiveClient } from "@/components/live/PublicLiveClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Live vitals",
};

export default async function LivePage({ params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  return (
    <AlertProvider initialNowMs={Date.now()} publicId={publicId}>
      <PublicLiveClient />
    </AlertProvider>
  );
}
