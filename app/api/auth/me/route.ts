import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { jsonError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAdminSession();
  if (!session) return jsonError(401, "Not signed in.");
  return NextResponse.json({
    user: { id: session.sub, name: session.name, role: session.role, email: session.email },
  });
}
