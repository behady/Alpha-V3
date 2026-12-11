import * as XLSX from 'xlsx';
import { signalLater } from "@/lib/historySignalLater";

export const CHART_COLORS = [
  "#60d297",
  "#f39c12",
  "#EB5757",
  "#56CCF2",
  "#27ae60",
  "#FFD700",
  "#17ABC0",
  "#4eb37f"
];

export function parseMoney(v: unknown): number {
  return Number(v ?? 0) || 0;
}

/**
 * Which branch the report on screen is about, stamped on every export so a sheet that leaves the
 * app still says whose money it is. Set by the reports page; null for a clinic with no branches
 * (then no column is added). Module state on purpose: the tabs build their rows in a dozen places
 * and all of them end up in `exportToExcel`.
 */
let exportBranchLabel: string | null = null;
export function setExportBranchLabel(label: string | null): void {
  exportBranchLabel = label;
}
/**
 * Exports an array of objects to an Excel file.
 * @param data Array of objects (each object is a row, keys are column headers)
 * @param filename Name of the file (without .xlsx extension)
 * @param isAr Boolean indicating if the report is in Arabic (sets RTL)
 */
export function exportToExcel(
  data: Record<string, any>[],
  filename: string,
  isAr: boolean = false,
  history?: { action: string; patientId?: string | null },
) {
  if (data.length === 0) {
    console.warn("No data to export");
    return;
  }
  // A "Branch" column last, unless the tab already made one.
  const branchKey = isAr ? "الفرع" : "Branch";
  const rows = exportBranchLabel === null ? data : data.map((row) => (branchKey in row ? row : { ...row, [branchKey]: exportBranchLabel }));
  const worksheet = XLSX.utils.json_to_sheet(rows);
  
  // Apply RTL view if Arabic
  if (isAr) {
    if (!worksheet['!views']) {
      worksheet['!views'] = [];
    }
    worksheet['!views'].push({ rightToLeft: true });
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Report");
  
  XLSX.writeFile(workbook, `${filename}.xlsx`);
  signalLater({ kind: "export", action: history?.action || "report_xlsx", patientId: history?.patientId ?? null, label: filename });
}
