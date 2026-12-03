import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { getReportForUser } from "@/lib/report/handlers";
import { buildInterviewReportPdf } from "@/lib/report/pdf";
import {
  canExportReportPdf,
  EXPORT_UNSUPPORTED_MESSAGE,
  reportExportFilename,
} from "@/lib/report/export-policy";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ reportId: string }> },
) {
  try {
    const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
    const user = await getCurrentUser(token || "");
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { reportId } = await params;
    const result = await getReportForUser(user.id, reportId);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // ONE policy, shared with the report page's download button, so the
    // visible capability and the route can never disagree. See
    // `lib/report/export-policy.ts`.
    if (!canExportReportPdf(result.report)) {
      return NextResponse.json({ error: EXPORT_UNSUPPORTED_MESSAGE }, { status: 404 });
    }

    const bytes = await buildInterviewReportPdf(result.report);
    const filename = reportExportFilename(result.report);
    // Copy this view's bytes into a fresh ArrayBuffer. A Uint8Array may cover
    // only a range within a larger backing buffer, which would corrupt the PDF
    // response if returned directly.
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    return new NextResponse(body.buffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Interview PDF export failed:", error);
    return NextResponse.json({ error: "Unable to create the PDF report." }, { status: 500 });
  }
}
