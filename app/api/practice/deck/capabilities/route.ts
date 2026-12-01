import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { isPptxConversionConfigured } from "@/lib/deck/pptx-convert";

/**
 * What the deck upload step may advertise. `pptx` is false when no PPTX → PDF
 * backend is configured, so the step stops promising PowerPoint uploads that
 * would only end in a `backend-unconfigured` 502.
 */
export async function GET(request: NextRequest) {
  const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
  const currentUser = await getCurrentUser(token || "");

  if (!currentUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json(
    { pptx: isPptxConversionConfigured() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
