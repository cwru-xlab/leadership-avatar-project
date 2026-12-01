import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { DECK_UPLOAD_CHUNK_BYTES, DECK_UPLOAD_MAX_PARTS } from "@/lib/deck/types";
import { s3Storage } from "@/lib/s3-client";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Receive one chunk of a large deck upload:
 *   PUT /api/practice/deck/upload/chunk?uploadId=<uuid>&index=<n>
 *   body: raw bytes (application/octet-stream), at most DECK_UPLOAD_CHUNK_BYTES
 *
 * The chunk is staged privately in S3 under the authenticated user's own
 * prefix. No validation of deck content happens here — that runs once on the
 * assembled bytes in the upload route.
 */
export async function PUT(request: NextRequest) {
  const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
  const currentUser = await getCurrentUser(token || "");

  if (!currentUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const uploadId = request.nextUrl.searchParams.get("uploadId") ?? "";
  const index = Number(request.nextUrl.searchParams.get("index"));

  if (
    !UUID_RE.test(uploadId) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= DECK_UPLOAD_MAX_PARTS
  ) {
    return NextResponse.json(
      {
        error: "That upload could not be continued.",
        fix: "Choose the deck file again to restart the upload.",
        code: "upload-incomplete",
      },
      { status: 400 },
    );
  }

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > DECK_UPLOAD_CHUNK_BYTES) {
    return NextResponse.json(
      {
        error: "That upload could not be continued.",
        fix: "Reload the page and choose the deck file again.",
        code: "upload-incomplete",
      },
      { status: 400 },
    );
  }

  const body = Buffer.from(await request.arrayBuffer());

  if (body.length === 0 || body.length > DECK_UPLOAD_CHUNK_BYTES) {
    return NextResponse.json(
      {
        error: "That upload could not be continued.",
        fix: "Reload the page and choose the deck file again.",
        code: "upload-incomplete",
      },
      { status: 400 },
    );
  }

  try {
    await s3Storage.saveDeckUploadPart(currentUser.id, uploadId, index, body);
  } catch (error) {
    console.error("Deck upload chunk failed:", {
      userId: currentUser.id,
      index,
      error,
    });

    return NextResponse.json(
      {
        error: "Part of that upload could not be saved.",
        fix: "Try again in a moment with the same file.",
        code: "upload-failed",
      },
      { status: 500 },
    );
  }

  return new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}
