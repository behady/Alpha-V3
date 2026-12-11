export interface Note {
  id: string;
  title?: string;
  date?: string;
  tooth?: string;
  procedure?: string;
  procedures?: string[];
  cost?: number | string;
  unitCost?: number | string;
  unitsCount?: number;
  pricingFormula?: string;
  /** Which billing rule produced `cost`. Absent on notes written before rules existed. */
  pricingMode?: "per_tooth" | "flat" | "per_arch";
  note?: string;
  doctor?: string;
  doctorId?: string;
  ledgerId?: string;
  status?: 'Planned' | 'Ongoing' | 'Completed'; 
  serviceName?: string | null;
  serviceId?: string | null;
  /** Who the note is charged to. Stamped by the procedures API; absent (Private) on older notes. */
  payerId?: string | null;
  payerName?: string | null;
  /** Every price-list entry the free-text procedure names resolved to (a note can hold several). */
  serviceIds?: string[];
  /** Procedure names that matched no price-list entry, so reports can disclose what they missed. */
  unmatchedProcedures?: string[];
  beforeImage?: string;
  afterImage?: string;
  /** Photographs of this treatment, attached through the procedures API. See lib/notePhotos. */
  photos?: unknown;
  createdAt?: any;
  appointmentId?: string | null;
  isContinued?: boolean;
  /**
   * Position when the timeline is set to manual order, written by drag-and-drop.
   *
   * Stored on the note rather than in a per-user preference because the order a doctor arranges
   * their treatment plan into is clinical information — the assistant opening the same patient
   * needs to see the same sequence, not their own.
   */
  sortIndex?: number;
  /** A plan job's note (part 8): which plan, option, line and the job's own visit (1-based). */
  planId?: string;
  planOptionId?: string;
  planLineId?: string;
  planVisit?: number;
}

export interface RelatedAppointment {
  id: string;
  clinicalNoteId?: string;
  /** The branch the visit was booked at. Decides which price lists the note may charge. */
  branchId?: string | null;
  branchName?: string | null;
  date?: string;
  time?: string;
  doctor?: string;
  doctorName?: string;
  status?: string;
  treatment?: string;
  createdAt?: { toMillis?: () => number, toDate?: () => Date };
  /** Agreed plan jobs this visit holds (part 9, lib/planBooking). Read only here. */
  planItems?: unknown;
}

export interface Staff { id: string; name: string; role: string; commissionPercentage?: number; }
export interface Service {
  id: string;
  name: string;
  /** The Arabic name, shown to Arabic users; `name` stays the row's key. See lib/serviceName. */
  nameAr?: string;
  price: number;
  requiresLab?: boolean;
  estimatedLabFee?: number;
  category?: string;
  icon?: string;
  /**
   * Whether the price multiplies by the teeth selected. Absent on services created before this
   * existed — treated as "per_tooth", which is what the system always did.
   */
  pricingMode?: "per_tooth" | "flat" | "per_arch";
}
