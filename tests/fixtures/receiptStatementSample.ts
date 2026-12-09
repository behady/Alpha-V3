// A fixed statement payload (no clock, no random serial), shared by the fixture generator and
// tests/orthoReceipt.test.mts, so the "before" statement fixtures can be compared byte for byte.
type Tx = import("../../src/lib/receiptRender").ReceiptLedgerTransaction;
type Payload = import("../../src/lib/receiptRender").DentalReceiptPdfPayload;

export const STATEMENT_ROWS: Tx[] = [
  { id: "p1", date: "2026-12-01", description: "Root canal treatment (T: 36)", type: "procedure", cost: 2500, paid: 0, doctorName: "Dr. Sara Ahmed", listPrice: 3000, discountAmount: 500 },
  { id: "p2", date: "2026-12-08", description: "Composite filling (T: 14)", type: "procedure", cost: 800, paid: 0, doctorName: "Dr. Sara Ahmed" },
  { id: "y1", date: "2026-12-01", description: "Payment for root canal", type: "payment", cost: 0, paid: 1500, method: "Cash", procedureId: "p1", addedBy: "Mona", receiptNumber: "R-2026-0041" },
  { id: "y2", date: "2026-12-08", description: "Payment for root canal", type: "payment", cost: 0, paid: 1000, method: "Visa", procedureId: "p1", addedBy: "Mona", receiptNumber: "R-2026-0042" },
];

/** The statement as the print path builds it, pinned to a fixed serial and print time. */
type BuildOptions = Parameters<typeof import("../../src/lib/receiptRender").buildDentalReceiptPayloadFromLedger>[0];

export function fixedStatement(build: (o: BuildOptions) => Payload, extra: Partial<BuildOptions> = {}): Payload {
  const p = build({
    clinicName: "Sample Clinic", clinicPhone: "+20 2 1234 5678", clinicAddress: "1 Nile St., Cairo", currency: "EGP",
    patientName: "Mona Ali", patientPhone: "0100 000 0000", patientId: "pt0001",
    transactions: STATEMENT_ROWS,
    totals: { totalTreatment: 3300, totalPaid: 2500, balance: 800 },
    ...extra,
  });
  return { ...p, receiptSerial: "ST-PT0001-FIXED", printedAtIso: "2026-12-09T10:30:00.000Z" };
}
