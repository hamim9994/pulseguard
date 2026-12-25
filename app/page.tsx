import { AlertProvider } from "@/components/providers/AlertProvider";
import { PublicLiveClient } from "@/components/live/PublicLiveClient";
import { DEFAULT_PUBLIC_ID } from "@/lib/data-mode";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <AlertProvider initialNowMs={Date.now()} publicId={DEFAULT_PUBLIC_ID}>
      <PublicLiveClient />
    </AlertProvider>
  );
}
