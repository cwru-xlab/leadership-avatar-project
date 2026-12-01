import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import {
  DECK_REJECTIONS,
  DECK_UPLOAD_CHUNK_BYTES,
  MAX_DECK_SIZE_BYTES,
} from "@/lib/deck/types";

/**
 * Begin a chunked deck upload (decks too large for one Vercel request,
 * which caps bodies at 4.5 MB). Returns a server-generated uploadId and the
 * chunk size; the browser then PUTs each chunk to ../chunk and finishes with
 * a JSON POST to ../ (the normal upload route).
 *
 * The size is checked here so an oversized deck is rejected before any bytes
 * move. The final size is checked again on assembly.
 */
export async function POST(request: NextRequest) {
  const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
  const currentUser = await getCurrentUser(token || "");

  if (!currentUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    size?: unknown;
  } | null;
  const size = typeof body?.size === "number" ? body.size : NaN;

  if (!Number.isFinite(size) || size <= 0) {
    const empty = DECK_REJECTIONS.empty;

    return NextResponse.json(
      { error: empty.reason, fix: empty.fix, code: "empty" },
      { status: 400 },
    );
  }
  if (size > MAX_DECK_SIZE_BYTES) {
    const tooLarge = DECK_REJECTIONS["too-large"];

    return NextResponse.json(
      { error: tooLarge.reason, fix: tooLarge.fix, code: "too-large" },
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      uploadId: randomUUID(),
      chunkBytes: DECK_UPLOAD_CHUNK_BYTES,
      partCount: Math.ceil(size / DECK_UPLOAD_CHUNK_BYTES),
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
