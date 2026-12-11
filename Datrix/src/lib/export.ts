import * as XLSX from "xlsx";
import type { ColumnSchema, VerifiedRow } from "./types";

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function escapeCsv(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "datrix-dataset"
  );
}

/**
 * Builds clean flat records containing only the selected dataset columns (no confidence columns).
 */
function buildCleanRecords(
  columns: ColumnSchema[],
  rows: VerifiedRow[]
): Array<Record<string, string>> {
  return rows.map((row) => {
    const record: Record<string, string> = {};
    for (const col of columns) {
      const cell = row.cells[col.key];
      record[col.label] = cell?.value ?? "";
    }
    return record;
  });
}

/**
 * Exports verified rows to clean UTF-8 BOM CSV without confidence metadata columns.
 */
export function exportAsCsv(
  title: string,
  columns: ColumnSchema[],
  rows: VerifiedRow[]
): void {
  const records = buildCleanRecords(columns, rows);
  if (records.length === 0) return;

  const headers = Object.keys(records[0]);
  const lines = [
    headers.map(escapeCsv).join(","),
    ...records.map((rec) => headers.map((h) => escapeCsv(rec[h] ?? "")).join(",")),
  ];

  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerDownload(`${slugify(title)}.csv`, blob);
}

/**
 * Exports verified rows as clean structured JSON without confidence columns.
 */
export function exportAsJson(
  title: string,
  columns: ColumnSchema[],
  rows: VerifiedRow[]
): void {
  const cleanRows = rows.map((row) => {
    const entry: Record<string, string | null> = {};
    for (const col of columns) {
      entry[col.key] = row.cells[col.key]?.value ?? null;
    }
    return entry;
  });

  const payload = {
    datasetTitle: title,
    exportedAt: new Date().toISOString(),
    rowCount: cleanRows.length,
    columns: columns.map((c) => ({ key: c.key, label: c.label })),
    rows: cleanRows,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8;",
  });
  triggerDownload(`${slugify(title)}.json`, blob);
}

/**
 * Exports verified rows as a real OOXML `.xlsx` Excel workbook with clean columns only.
 */
export function exportAsExcel(
  title: string,
  columns: ColumnSchema[],
  rows: VerifiedRow[]
): void {
  const records = buildCleanRecords(columns, rows);
  const worksheet = XLSX.utils.json_to_sheet(records);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Datrix Dataset");
  const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;

  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerDownload(`${slugify(title)}.xlsx`, blob);
}
