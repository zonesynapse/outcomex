import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../firebase";

export const DEFAULT_ADMISSION_ACADEMIC_YEAR = "2026-2027";
const ADMISSION_YEARS_COLLECTION = "settings_admission_years";
const ADMISSION_YEARS_DOC_ID = "global";
const STORAGE_KEY = "admission_selected_academic_year";
const CACHE_KEY = "admission_academic_years_cache_v1";

function readCachedConfig() {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const years = normalizeAcademicYearList(parsed?.years);
    const yearRanges = normalizeYearRanges(years, parsed?.yearRanges || {});
    return { years, yearRanges };
  } catch {
    return null;
  }
}

function writeCachedConfig(years, yearRanges) {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ years, yearRanges }));
  } catch {
    // ignore storage errors
  }
}

export function getDefaultDateRangeForYear(yearStr) {
  const trimmed = String(yearStr || "").trim();
  const match = trimmed.match(/^(\d{4})-(\d{4})$/);
  if (!match) {
    return { fromDate: "2026-01-01", toDate: "2027-03-31" };
  }
  const startYear = parseInt(match[1], 10);
  const endYear = parseInt(match[2], 10);
  if (trimmed === DEFAULT_ADMISSION_ACADEMIC_YEAR) {
    return { fromDate: "2026-01-01", toDate: "2027-03-31" };
  }
  return {
    fromDate: `${startYear}-04-01`,
    toDate: `${endYear}-03-31`,
  };
}

export function normalizeAcademicYearList(years = []) {
  const set = new Set([DEFAULT_ADMISSION_ACADEMIC_YEAR]);
  (Array.isArray(years) ? years : []).forEach((y) => {
    const trimmed = String(y || "").trim();
    if (/^\d{4}-\d{4}$/.test(trimmed)) {
      set.add(trimmed);
    }
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function normalizeYearRanges(years = [], rawRanges = {}) {
  const normalized = {};
  normalizeAcademicYearList(years).forEach((yr) => {
    const def = getDefaultDateRangeForYear(yr);
    const existing = rawRanges?.[yr] || {};
    normalized[yr] = {
      fromDate: existing.fromDate || def.fromDate,
      toDate: existing.toDate || def.toDate,
    };
  });
  return normalized;
}

export function toIsoDate(value) {
  if (!value) return "";
  if (typeof value === "object" && typeof value.toDate === "function") {
    try {
      return value.toDate().toISOString().slice(0, 10);
    } catch {
      return "";
    }
  }
  if (typeof value === "number" || value instanceof Date) {
    const d = new Date(value);
    return !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : "";
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) {
    const [dd, mm, yyyy] = str.split("/");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (/^\d{2}-\d{2}-\d{4}$/.test(str)) {
    const [dd, mm, yyyy] = str.split("-");
    return `${yyyy}-${mm}-${dd}`;
  }
  const parsed = new Date(str);
  return !isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : "";
}

export function resolveRecordAcademicYear(record, yearRanges = {}) {
  // 1. Explicit admission-module tag takes precedence when present
  const explicitAdmissionAy = String(record?.admissionAcademicYear || "").trim();
  if (explicitAdmissionAy && /^\d{4}-\d{4}$/.test(explicitAdmissionAy)) {
    return explicitAdmissionAy;
  }

  // 2. Match by record date against configured Academic Year date ranges
  const isoDate =
    toIsoDate(record?.enquiryDate) ||
    toIsoDate(record?.admissionDate) ||
    toIsoDate(record?.createdAt);

  const rangeEntries = Object.entries(yearRanges || {}).sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  if (isoDate && rangeEntries.length > 0) {
    for (const [yr, range] of rangeEntries) {
      const from = range?.fromDate || "";
      const to = range?.toDate || "";
      if (from && to && isoDate >= from && isoDate <= to) {
        return yr;
      }
      if (from && !to && isoDate >= from) {
        return yr;
      }
      if (!from && to && isoDate <= to) {
        return yr;
      }
    }
    // Legacy dates older than the base year's start belong to 2026-2027
    const baseFrom = yearRanges?.[DEFAULT_ADMISSION_ACADEMIC_YEAR]?.fromDate || "2026-01-01";
    if (isoDate < baseFrom) {
      return DEFAULT_ADMISSION_ACADEMIC_YEAR;
    }
  }

  return DEFAULT_ADMISSION_ACADEMIC_YEAR;
}

export function resolveStudentAcademicYear(student, yearRanges = {}) {
  const explicitAdmissionAy = String(student?.admissionAcademicYear || "").trim();
  if (explicitAdmissionAy && /^\d{4}-\d{4}$/.test(explicitAdmissionAy)) {
    return explicitAdmissionAy;
  }

  const batchStr = String(student?.batch || "").trim();
  const batchMatch = batchStr.match(/^(\d{4})-\d{4}$/);
  if (batchMatch) {
    const startYear = parseInt(batchMatch[1], 10);
    if (startYear >= 2027) {
      return `${startYear}-${startYear + 1}`;
    }
  }

  const isoDate = toIsoDate(student?.admissionDate) || toIsoDate(student?.createdAt);
  const rangeEntries = Object.entries(yearRanges || {}).sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  if (isoDate && rangeEntries.length > 0) {
    for (const [yr, range] of rangeEntries) {
      if (yr === DEFAULT_ADMISSION_ACADEMIC_YEAR) continue;
      const from = range?.fromDate || "";
      const to = range?.toDate || "";
      if (from && to && isoDate >= from && isoDate <= to) {
        return yr;
      }
    }
  }

  return DEFAULT_ADMISSION_ACADEMIC_YEAR;
}

export function suggestNextAcademicYear(existingYears = []) {
  const normalized = normalizeAcademicYearList(existingYears);
  const last = normalized[normalized.length - 1] || DEFAULT_ADMISSION_ACADEMIC_YEAR;
  const match = last.match(/^(\d{4})-(\d{4})$/);
  if (!match) return "2027-2028";
  const nextStart = parseInt(match[1], 10) + 1;
  return `${nextStart}-${nextStart + 1}`;
}

export function getStoredSelectedAcademicYear() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && /^\d{4}-\d{4}$/.test(saved.trim())) {
      return saved.trim();
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ADMISSION_ACADEMIC_YEAR;
}

export function setStoredSelectedAcademicYear(year) {
  try {
    if (year) {
      window.localStorage.setItem(STORAGE_KEY, String(year).trim());
    }
  } catch {
    // ignore storage errors
  }
}

export function getInitialAcademicYearsState() {
  return (
    readCachedConfig() || {
      years: [DEFAULT_ADMISSION_ACADEMIC_YEAR],
      yearRanges: normalizeYearRanges([DEFAULT_ADMISSION_ACADEMIC_YEAR], {}),
    }
  );
}

export function getAdmissionAcademicYearsRealtime(onData, onError) {
  const ref = doc(db, ADMISSION_YEARS_COLLECTION, ADMISSION_YEARS_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      const data = snap.exists() ? snap.data() : {};
      const cached = readCachedConfig();
      const years = normalizeAcademicYearList([
        ...(Array.isArray(data?.years) ? data.years : []),
        ...(Array.isArray(cached?.years) ? cached.years : []),
      ]);
      const yearRanges = normalizeYearRanges(years, {
        ...(cached?.yearRanges || {}),
        ...(data?.yearRanges || {}),
      });
      writeCachedConfig(years, yearRanges);
      onData({ years, yearRanges });
    },
    (error) => {
      if (onError) onError(error);
      else console.error("Failed to fetch admission academic years:", error);
      const fallback = getInitialAcademicYearsState();
      onData(fallback);
    }
  );
}

async function persistWithGracefulPending(writePromise) {
  let timer;
  const pendingFallback = new Promise((resolve) => {
    timer = setTimeout(() => resolve("pending"), 2500);
  });
  try {
    await Promise.race([writePromise, pendingFallback]);
  } finally {
    clearTimeout(timer);
  }
}

export async function addAdmissionAcademicYear(rawYear, range = {}, existingYears = []) {
  const year = String(rawYear || "").trim();
  const match = year.match(/^(\d{4})-(\d{4})$/);
  if (!match) {
    throw new Error("Academic year must be in YYYY-YYYY format (e.g. 2027-2028).");
  }
  const start = parseInt(match[1], 10);
  const end = parseInt(match[2], 10);
  if (end !== start + 1) {
    throw new Error("End year must be start year + 1 (e.g. 2027-2028).");
  }

  const def = getDefaultDateRangeForYear(year);
  const fromDate = String(range.fromDate || def.fromDate).trim();
  const toDate = String(range.toDate || def.toDate).trim();
  if (!fromDate || !toDate) {
    throw new Error("Both From Date and To Date are required.");
  }
  if (fromDate > toDate) {
    throw new Error("From Date cannot be after To Date.");
  }

  const cached = readCachedConfig();
  const nextYears = normalizeAcademicYearList([
    ...(Array.isArray(existingYears) ? existingYears : []),
    ...(Array.isArray(cached?.years) ? cached.years : []),
    year,
  ]);
  const nextRanges = normalizeYearRanges(nextYears, {
    ...(cached?.yearRanges || {}),
    [year]: { fromDate, toDate },
  });
  writeCachedConfig(nextYears, nextRanges);

  const ref = doc(db, ADMISSION_YEARS_COLLECTION, ADMISSION_YEARS_DOC_ID);
  const writePromise = setDoc(
    ref,
    {
      years: nextYears,
      yearRanges: {
        [year]: { fromDate, toDate },
      },
      updatedAt: Date.now(),
    },
    { merge: true }
  );

  await persistWithGracefulPending(writePromise);
  return year;
}

export async function updateAdmissionYearRange(year, range = {}, existingYears = []) {
  const target = String(year || "").trim();
  if (!/^\d{4}-\d{4}$/.test(target)) {
    throw new Error("Invalid academic year.");
  }
  const fromDate = String(range.fromDate || "").trim();
  const toDate = String(range.toDate || "").trim();
  if (!fromDate || !toDate) {
    throw new Error("Both From Date and To Date are required.");
  }
  if (fromDate > toDate) {
    throw new Error("From Date cannot be after To Date.");
  }

  const cached = readCachedConfig();
  const nextYears = normalizeAcademicYearList([
    ...(Array.isArray(existingYears) ? existingYears : []),
    ...(Array.isArray(cached?.years) ? cached.years : []),
    target,
  ]);
  const nextRanges = normalizeYearRanges(nextYears, {
    ...(cached?.yearRanges || {}),
    [target]: { fromDate, toDate },
  });
  writeCachedConfig(nextYears, nextRanges);

  const ref = doc(db, ADMISSION_YEARS_COLLECTION, ADMISSION_YEARS_DOC_ID);
  const writePromise = setDoc(
    ref,
    {
      years: nextYears,
      yearRanges: {
        [target]: { fromDate, toDate },
      },
      updatedAt: Date.now(),
    },
    { merge: true }
  );

  await persistWithGracefulPending(writePromise);
}
