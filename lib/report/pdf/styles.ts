import { StyleSheet } from "@react-pdf/renderer";

/**
 * Small shared style contract for report specialty sections. A future
 * ReportDocument can compose these with its document-level typography tokens.
 */
export const specialtyPdfStyles = StyleSheet.create({
  section: { marginTop: 18 },
  title: { color: "#003871", fontSize: 16, fontWeight: 700, marginBottom: 8 },
  subtitle: { color: "#585e79", fontSize: 9, lineHeight: 1.4, marginBottom: 8 },
  card: { borderColor: "#dcdee1", borderWidth: 1, borderRadius: 4, marginBottom: 8, padding: 10 },
  row: { flexDirection: "row", marginBottom: 4 },
  label: { color: "#585e79", fontSize: 9, fontWeight: 700, width: "35%" },
  value: { color: "#09143a", fontSize: 9, lineHeight: 1.35, width: "65%" },
  body: { color: "#09143a", fontSize: 9.5, lineHeight: 1.45 },
  muted: { color: "#585e79", fontSize: 8.5, lineHeight: 1.4 },
  quote: { borderLeftColor: "#007ab8", borderLeftWidth: 2, color: "#09143a", fontSize: 9, fontStyle: "italic", lineHeight: 1.4, marginTop: 5, paddingLeft: 7 },
  listItem: { color: "#09143a", fontSize: 9, lineHeight: 1.4, marginBottom: 3 },
  outcomeCaption: { color: "#585e79", fontSize: 8.5, lineHeight: 1.35, marginTop: 6 },
  code: { color: "#09143a", fontFamily: "Courier", fontSize: 8, lineHeight: 1.3 },
});
