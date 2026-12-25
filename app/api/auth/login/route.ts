import { NextResponse } from "next/server";
import { hasDatabase } from "@/db/index";
import { createSessionToken, hashPassword, sessionCookieOptions, verifyPassword } from "@/lib/auth";
import { loginSchema } from "@/lib/contracts";
import { errorMessage, jsonError } from "@/lib/server/http";
import { countAdminUsers, createAdminUser, findAdminByEmail } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!hasDatabase()) {
    return jsonError(503, "The account database is not configured. Set DATABASE_URL and run the migration and seed.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, "Enter a valid email address and password.");
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;

  try {
    let user = await findAdminByEmail(email);

    // First-run convenience: if no caregiver account exists yet, bootstrap one from env vars.
    if (!user && (await countAdminUsers()) === 0) {
      const bootstrapEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const bootstrapPassword = process.env.ADMIN_PASSWORD;
      if (bootstrapEmail && bootstrapPassword && email === bootstrapEmail && password === bootstrapPassword) {
        user = await createAdminUser({
          email,
          name: process.env.ADMIN_NAME?.trim() || "Hamim",
          role: "Primary caregiver",
          passwordHash: hashPassword(password),
        });
      }
    }

    if (!user || !verifyPassword(password, user.passwordHash)) {
      return jsonError(401, "Incorrect email or password.");
    }

    const token = createSessionToken({ sub: user.id, email: user.email, name: user.name, role: user.role });
    const response = NextResponse.json({
      user: { name: user.name, role: user.role, email: user.email },
    });
    response.cookies.set({ ...sessionCookieOptions(), value: token });
    return response;
  } catch (error) {
    return jsonError(500, errorMessage(error));
  }
}
