import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { getReportForUser } from "@/lib/report/handlers";
import { buildInterviewReportPdf } from "@/lib/report/pdf";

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
    // This export is intentionally limited to post-interview reports. Other
    // practice types have their own report-specific panels and should not get a
    // misleading partial PDF from this interview-focused layout.
    if (result.report.status !== "READY" || result.report.input?.kind !== "interview") {
      return NextResponse.json({ error: "A completed interview report is required." }, { status: 404 });
    }

    const bytes = await buildInterviewReportPdf(result.report);
    const safeDate = (result.report.completedAt ?? result.report.startedAt).slice(0, 10);
    // Copy this view's bytes into a fresh ArrayBuffer. A Uint8Array may cover
    // only a range within a larger backing buffer, which would corrupt the PDF
    // response if returned directly.
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    return new NextResponse(body.buffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="leadership-avatar-interview-report-${safeDate}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Interview PDF export failed:", error);
    return NextResponse.json({ error: "Unable to create the PDF report." }, { status: 500 });
  }
}
