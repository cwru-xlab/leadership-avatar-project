import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { isInfluenceKind, previewInfluence } from "@/lib/practice/influence-preview";

/**
 * #119: preview what a customization input will change in the conversation.
 * The text is used once for the preview; it is never stored, and only its
 * length is logged (never the text itself).
 */
export const runtime = "nodejs";
export const maxDuration = 30;

function response(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
  const currentUser = await getCurrentUser(token || "");
  if (!currentUser) return response({ error: "Unauthorized" }, 401);

  let body: { kind?: unknown; text?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return response({ error: "Invalid JSON body" }, 400);
  }
  if (!isInfluenceKind(body?.kind)) return response({ error: "Unknown kind" }, 400);
  if (typeof body?.text !== "string") return response({ error: "text is required" }, 400);

  try {
    const preview = await previewInfluence(body.kind, body.text);
    return response({ ...preview }, 200);
  } catch (error) {
    console.error("Influence preview failed", {
      kind: body.kind,
      inputLength: body.text.length,
      error: error instanceof Error ? error.constructor.name : typeof error,
    });
    return response({ error: "Preview unavailable" }, 502);
  }
}
