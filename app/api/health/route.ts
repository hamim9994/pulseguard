import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import {
  getDeviceId,
  getPublicId,
  hasFirebaseAdminCredentials,
  hasVapidConfig,
  isLiveMode,
} from "@/lib/server/env";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    mode: isLiveMode() ? "live" : "demo",
    deviceId: getDeviceId(),
    publicId: getPublicId(),
    database: hasDatabase(),
    firebaseAdmin: hasFirebaseAdminCredentials(),
    webPush: hasVapidConfig(),
    time: new Date().toISOString(),
  });
}
