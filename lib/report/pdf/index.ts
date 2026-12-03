/**
 * Public import surface for the PDF report's mode-specific sections.
 *
 * These are wired into the default export document by `./document` — a caller
 * does NOT need to pass them through the `extraSections` seam. They are named
 * here so a verifier can render one family in isolation.
 */
export {
  ConversationEndPdfSection,
  DeckTimelinePdfSection,
  DeckVerdictPdfSection,
  DifficultConversationPdfSection,
  DisengagementDeclinePdfSection,
  ElevatorPitchPdfSection,
  NegotiationTriplePdfSection,
  NetworkingPdfSection,
  PersonaDisclaimerPdfSection,
  PersonaModePdfSection,
  PitchEarlyEndPdfSection,
  ProblemInterviewPdfSection,
  ScenarioSnapshotPdfSection,
  SpecialtyReportPdfLead,
  SpecialtyReportPdfSections,
  TechnicalCodingPdfSection,
} from "./specialty-sections";
