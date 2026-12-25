import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@/lib/contracts";
import { hasVapidConfig } from "@/lib/server/env";
import { errorMessage, guardLiveAdmin, jsonError } from "@/lib/server/http";
import { deletePushSubscriptionByEndpoint, savePushSubscription } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    configured: hasVapidConfig(),
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null,
    database: hasDatabase(),
  });
}

export async function POST(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) return jsonError(503, "DATABASE_URL is not configured.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }
  const parsed = pushSubscriptionSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Invalid push subscription payload.");

  try {
    await savePushSubscription({
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      label: parsed.data.label,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}

export async function DELETE(request: Request) {
  const guard = await guardLiveAdmin();
  if (guard) return guard;
  if (!hasDatabase()) return jsonError(503, "DATABASE_URL is not configured.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }
  const parsed = pushUnsubscribeSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, "Invalid unsubscribe payload.");

  try {
    await deletePushSubscriptionByEndpoint(parsed.data.endpoint);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
