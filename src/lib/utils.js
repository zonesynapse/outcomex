import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { deleteField, doc, getDoc, collection, getDocs, query, where } from "firebase/firestore";
import { isDeptMatch } from "./departmentRegistry";

/**
 * Utility for merging tailwind classes
 */
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function sanitizeKey(key) {
  if (!key) return "";
  return String(key).replace(/[.#$[\]/ ]/g, '_');
}

export function formatProgrammeKey(p) {
  if (!p) return "";
  const trimmed = String(p).trim();
  // Strip trailing dot on abbreviated degrees (e.g. "B.E." -> "B_E", "B.Sc." -> "B_Sc") so keys stay canonical
  const withoutTrailingDot = /^([A-Za-z]{1,4}\.)+$/.test(trimmed) || /\.[A-Za-z]{1,5}\.$/.test(trimmed)
    ? trimmed.replace(/\.+$/, '')
    : trimmed;
  return withoutTrailingDot.replace(/[.#$[\]/ ]/g, '_');
}

export function formatProgDisplay(prog) {
  if (!prog) return "";
  const str = String(prog).trim();
  if (!str.includes('_')) return str;
  const parts = str.split('_').filter(Boolean);
  // Abbreviated degree tokens like B_E, B_Tech, M_E, M_Tech, B_Sc, M_Sc, Ph_D, B_C_A -> B.E., B.Tech., B.Sc., Ph.D.
  if (parts.length >= 2 && parts.every(seg => /^[A-Za-z]{1,4}$/.test(seg))) {
    return parts.join('.') + '.';
  }
  return parts.join(' ');
}

export function formatDepartmentDisplay(dept, prog) {
  if (!dept) return prog ? formatProgDisplay(prog) : "";
  let str = String(dept).trim().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  // Normalize leading sanitized degree tokens (e.g. "B E EEE" -> "B.E. EEE", "B Tech AI" -> "B.Tech. AI", "B Sc CS" -> "B.Sc. CS")
  const leadDegreeMatch = str.match(/^([A-Za-z]{1,4})\s+([A-Za-z]{1,4})\s+(.+)$/);
  if (leadDegreeMatch) {
    const [, p1, p2, rest] = leadDegreeMatch;
    if (p1.length <= 2 || /^(tech|arch|sc|com|voc|des|pharm|ed)$/i.test(p2)) {
      str = `${p1}.${p2}. ${rest}`;
    }
  }

  if (prog) {
    const formattedProg = formatProgDisplay(prog);
    const normStart = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (formattedProg && !normStart(str).startsWith(normStart(formattedProg))) {
      // Avoid prepending if str already starts with another degree token
      const alreadyHasDegree = /^[A-Za-z]{1,4}\.[A-Za-z]{1,5}\.?\s+/i.test(str);
      if (!alreadyHasDegree) {
        str = `${formattedProg} ${str}`;
      }
    }
  }

  return str;
}

/**
 * Dynamically strips degree / programme prefixes from department names without hardcoding specific degrees.
 * Supports any degree configured in Firestore now or created in the future (e.g. B.Arch, B.Des, B.Sc, M.Sc, Ph.D, etc.)
 */
export function stripDegreePrefixDynamic(deptStr, customProgrammes = []) {
  if (!deptStr) return "";
  const raw = String(deptStr).trim();

  // 1. Strip Anna University / college code prefix (e.g. "106 - ", "243 : ")
  const noCode = raw.replace(/^\d{2,4}\s*[-:_]\s*/, "").trim();

  // 2. Check against any known custom programmes from Firestore
  if (Array.isArray(customProgrammes) && customProgrammes.length > 0) {
    for (const prog of customProgrammes) {
      if (!prog) continue;
      const cleanProg = String(prog).trim();
      const escaped = cleanProg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const progRegex = new RegExp(`^${escaped}\\s*[-_:]?\\s*`, 'i');
      if (progRegex.test(noCode)) {
        const stripped = noCode.replace(progRegex, '').trim();
        if (stripped) return stripped;
      }
    }
  }

  // 3. Dynamic generic degree prefix stripping:
  // Matches any leading academic degree token (e.g. "B.E.", "B.Tech.", "B.Tech", "M.E.", "M.Tech.", "B.Sc.", "M.Sc.", "B.Arch", "B.Des", "B.Voc", "MBA", "MCA", "Ph.D.", "Integrated M.Tech", etc.)
  const dynamicRegex = /^(?:(?:integrated|int\.?)\s+)?(?:[a-z]{1,4}\.?(?:[a-z]{1,4}\.?)?|[a-z]{2,5})\s+/i;
  const match = noCode.match(dynamicRegex);
  if (match) {
    const candidate = noCode.slice(match[0].length).trim();
    if (candidate) return candidate;
  }

  return noCode || raw;
}

/**
 * Dynamically strips degree prefixes from sanitized keys (e.g. "b_tech_computer_science" -> "computer_science")
 */
export function stripSanitizedDegreePrefix(sanitizedKey, customProgrammes = []) {
  if (!sanitizedKey) return "";
  let str = String(sanitizedKey).trim();
  if (Array.isArray(customProgrammes)) {
    for (const p of customProgrammes) {
      if (!p) continue;
      const pSan = sanitizeKey(p).toLowerCase();
      if (pSan && str.toLowerCase().startsWith(`${pSan}_`)) {
        return str.slice(pSan.length + 1);
      }
    }
  }
  return str.replace(/^(?:(?:integrated|int)_)?(?:[a-z0-9]{1,4}_(?:[a-z0-9]{1,4}_)?|[a-z0-9]{2,5}_)/i, '');
}

/**
 * Dynamic department registry & matching engine backed by Firestore (department_metadata & programme_departments).
 * Purely data-driven with ZERO hardcoding.
 */
export {
  isDeptMatch,
  getDepartmentCode,
  extractAcronym,
  normalizeDept,
  extractDeptFromDocId,
  resolveCanonicalDeptFromFirestore,
  getDeptFromRegNo,
  ANNA_UNIV_DEPT_CODES
} from "./departmentRegistry";

export function getOrdinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function formatBatchDisplay(batch) {
  if (!batch) return "";
  // already canonical like "25 Batch (2025-29)" — return as-is to avoid double wrap
  if (/^\d{2}\s*Batch\s*\(/i.test(String(batch).trim())) return String(batch).trim();
  const parts = String(batch).split("-");
  const startYear = parseInt(parts[0]);
  if (isNaN(startYear)) return batch;
  const lastTwo = startYear % 100;

  let range = batch;
  if (parts.length === 2) {
    const endYear = parts[1];
    if (endYear.length === 4) {
      range = `${parts[0]}-${endYear.slice(-2)}`;
    }
  }

  return `${lastTwo} Batch (${range})`;
}

export function getRecentBatches(duration = 4) {
  const currentYear = new Date().getFullYear();
  const batches = [];
  // Show batches from 4 years ago to 1 year ahead
  for (let start = currentYear - 4; start <= currentYear + 1; start++) {
    const end = start + (parseInt(duration) || 4);
    batches.push(`${start}-${end}`);
  }
  return batches;
}

export function getAcademicYears(batch) {
  if (!batch) return [];
  const parts = batch.split("-").map(Number);
  const start = parts[0];
  const end = parts[1];
  const duration = end - start;
  return Array.from({ length: duration }, (_, i) => `${start + i}-${start + i + 1}`);
}

export function parseStudentDocId(id, availableProgrammes = []) {
  if (!id) return { batch: "", programme: "", department: "", section: "" };
  const parts = id.split('_');
  const batch = parts[0] || "";

  const remainingParts = parts.slice(1);
  if (remainingParts.length === 0) {
    return { batch, programme: "", department: "", section: "" };
  }

  let section = "";
  if (remainingParts.length > 1 && remainingParts[remainingParts.length - 1].toLowerCase().startsWith("sec")) {
    section = remainingParts.pop();
  }

  const normalizedCustomProgs = Array.isArray(availableProgrammes)
    ? Array.from(new Set(availableProgrammes.flatMap(p => [p, formatProgrammeKey(p)]).filter(Boolean)))
    : [];

  let matchedProgKey = "";
  for (let i = remainingParts.length - 1; i >= 1; i--) {
    const candidate = remainingParts.slice(0, i).join('_');
    if (normalizedCustomProgs.includes(candidate)) {
      matchedProgKey = candidate;
      remainingParts.splice(0, i);
      break;
    }
  }

  // Dynamic degree-token fallback when availableProgrammes wasn't provided or doesn't list legacy keys
  if (!matchedProgKey && remainingParts.length > 0) {
    const joined = remainingParts.join('_');
    const stripped = stripSanitizedDegreePrefix(joined, availableProgrammes);
    if (stripped && stripped !== joined && joined.endsWith(`_${stripped}`)) {
      matchedProgKey = joined.slice(0, joined.length - stripped.length - 1);
      const restParts = stripped.split('_');
      remainingParts.splice(0, remainingParts.length, ...restParts);
    } else {
      matchedProgKey = remainingParts.shift() || "";
    }
  }

  const department = remainingParts.join('_') || "";

  return {
    batch,
    programme: matchedProgKey,
    department,
    section
  };
}

export function compactAttendanceRecords(records) {
  if (!records || typeof records !== 'object') return {};
  const cleaned = {};

  for (const [recKey, recVal] of Object.entries(records)) {
    if (!recVal || typeof recVal !== 'object') continue;

    const parentTopic = (recVal.topicTaught || '').trim();
    const parentAid = (recVal.teachingAid || '').trim();
    const parentMethod = (recVal.teachingMethodology || '').trim();

    const rawStudents = recVal.students || {};
    let compactStudents = {};

    if (rawStudents && typeof rawStudents === 'object' && !Array.isArray(rawStudents)) {
      for (const [sKey, sVal] of Object.entries(rawStudents)) {
        if (!sVal) continue;
        let entry = typeof sVal === 'string' ? { status: sVal } : { ...sVal };

        // Strip student-level topic/aid/methodology if they match parent record or are empty
        if (entry.topicTaught && entry.topicTaught.trim() === parentTopic) delete entry.topicTaught;
        if (entry.teachingAid && entry.teachingAid === parentAid) delete entry.teachingAid;
        if (entry.teachingMethodology && entry.teachingMethodology === parentMethod) delete entry.teachingMethodology;

        if (entry.topicTaught === '') delete entry.topicTaught;
        if (entry.teachingAid === '') delete entry.teachingAid;
        if (entry.teachingMethodology === '') delete entry.teachingMethodology;

        compactStudents[sKey] = entry;
      }
    } else {
      compactStudents = rawStudents;
    }

    cleaned[recKey] = {
      ...recVal,
      students: compactStudents,
    };
  }

  return cleaned;
}

export function prepareAttendancePayload(updatedRecords, extraMeta = {}) {
  const safeRecords = updatedRecords && typeof updatedRecords === 'object' ? compactAttendanceRecords(updatedRecords) : {};
  const fullJson = JSON.stringify(safeRecords);

  // Safe chunk size limit per property (500 KB = 500,000 bytes)
  const CHUNK_SIZE = 500000;

  if (fullJson.length <= CHUNK_SIZE) {
    const payload = {
      records_json: fullJson,
      records: deleteField()
    };
    for (let i = 2; i <= 25; i++) {
      payload[`records_json_${i}`] = deleteField();
    }
    if (extraMeta) {
      Object.assign(payload, extraMeta);
    }
    return payload;
  }

  // Split updatedRecords entries into multiple JSON chunks <= CHUNK_SIZE
  const entries = Object.entries(safeRecords);
  const chunks = [];
  let currentChunk = {};
  let currentSize = 2; // For "{}"

  for (const [key, val] of entries) {
    const itemStr = JSON.stringify({ [key]: val });
    const itemLen = itemStr.length - 2; // Subtract length of outer {}
    if (currentSize + itemLen > CHUNK_SIZE && Object.keys(currentChunk).length > 0) {
      chunks.push(JSON.stringify(currentChunk));
      currentChunk = {};
      currentSize = 2;
    }
    currentChunk[key] = val;
    currentSize += itemLen + 1;
  }

  if (Object.keys(currentChunk).length > 0) {
    chunks.push(JSON.stringify(currentChunk));
  }

  const payload = {
    records_json: chunks[0] || "{}",
    records: deleteField()
  };

  for (let i = 1; i < chunks.length; i++) {
    payload[`records_json_${i + 1}`] = chunks[i];
  }

  for (let i = chunks.length + 1; i <= 25; i++) {
    payload[`records_json_${i}`] = deleteField();
  }

  if (extraMeta) {
    Object.assign(payload, extraMeta);
  }

  return payload;
}

export function normalizeDateStr(str) {
  if (!str) return '';
  const s = String(str).trim();
  // YYYY-M-D, YYYY-MM-DD, YYYY/M/D
  const m1 = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m1) {
    return `${m1[1]}-${m1[2].padStart(2, '0')}-${m1[3].padStart(2, '0')}`;
  }
  // D-M-YYYY, DD-MM-YYYY, D/M/YYYY
  const m2 = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m2) {
    return `${m2[3]}-${m2[2].padStart(2, '0')}-${m2[1].padStart(2, '0')}`;
  }
  return s;
}

export function extractPureDate(key) {
  if (!key) return '';
  const str = String(key).trim();
  const m = str.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/);
  if (m) return normalizeDateStr(m[1]);
  if (str.includes('_P')) return normalizeDateStr(str.slice(0, str.lastIndexOf('_P')));
  if (str.includes('_p')) return normalizeDateStr(str.slice(0, str.lastIndexOf('_p')));
  if (str.includes('_')) return normalizeDateStr(str.split('_')[0]);
  return normalizeDateStr(str);
}

export function smartMergeStudentsMap(map1 = {}, map2 = {}) {
  const merged = { ...(typeof map1 === 'object' && map1 !== null ? map1 : {}) };
  if (!map2 || typeof map2 !== 'object') return merged;

  Object.entries(map2).forEach(([id, val2]) => {
    if (merged[id] === undefined) {
      merged[id] = val2;
      return;
    }
    const val1 = merged[id];
    const p1 = parseStudentAttendanceVal(val1);
    const p2 = parseStudentAttendanceVal(val2);

    // Present 'P' wins over Absent 'A', exempt '-', or empty
    if (p2?.status === 'P' && p1?.status !== 'P') {
      merged[id] = typeof val2 === 'object' ? { ...(typeof val1 === 'object' ? val1 : {}), ...val2 } : val2;
    } else if (p1?.status === 'P' && p2?.status !== 'P') {
      // keep val1, but enrich missing metadata from val2
      if (typeof val1 === 'object' && typeof val2 === 'object') {
        merged[id] = { ...val2, ...val1 };
      }
    } else if (p2?.status === 'OD' && p1?.status !== 'OD') {
      merged[id] = typeof val2 === 'object' ? { ...(typeof val1 === 'object' ? val1 : {}), ...val2 } : val2;
    } else if (p1?.status === 'OD' && p2?.status !== 'OD') {
      if (typeof val1 === 'object' && typeof val2 === 'object') {
        merged[id] = { ...val2, ...val1 };
      }
    } else if (p2?.status === 'A' && p1?.status === '-') {
      // Exempt marker wins over a stale Absent merged in from another doc
      // for the same class — keep the existing '-' record.
      if (typeof val1 === 'object' && typeof val2 === 'object') {
        merged[id] = { ...val2, ...val1 };
      }
      // else keep val1 (already in merged)
    } else if (typeof val1 === 'object' && typeof val2 === 'object') {
      merged[id] = { ...val1, ...val2 };
    } else {
      merged[id] = val2;
    }
  });
  return merged;
}

export function getAttendanceRecords(attData) {
  if (!attData || typeof attData !== 'object') return {};

  const mergedRecords = {};

  const processRecordObject = (recObj) => {
    if (!recObj || typeof recObj !== 'object') return;

    if (Array.isArray(recObj)) {
      recObj.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const d = item.date || item._date || item.attendanceDate;
        const p = item.period || item._period || (idx + 1);
        if (d) {
          const normD = normalizeDateStr(d);
          const key = String(d).includes('_P') ? `${normD}_P${p}` : `${normD}_P${p}`;
          if (!mergedRecords[key]) {
            mergedRecords[key] = item;
          } else {
            mergedRecords[key] = {
              ...item,
              ...mergedRecords[key],
              students: smartMergeStudentsMap(mergedRecords[key].students, item.students)
            };
          }
        }
      });
      return;
    }

    Object.entries(recObj).forEach(([rk, rVal]) => {
      if (!rVal || typeof rVal !== 'object') return;
      if (rk.startsWith('_') || rk.startsWith('records_json') || rk === 'records' || rk === 'records_chunks') return;

      let normKey = rk;
      const dateMatch = rk.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/);
      if (dateMatch) {
        const datePart = normalizeDateStr(dateMatch[1]);
        let periodPart = "1";
        const pMatch = rk.match(/_P(\d+)|_period_?(\d+)|_(\d+)$/i);
        if (pMatch) {
          periodPart = String(parseInt(pMatch[1] || pMatch[2] || pMatch[3] || "1", 10));
        } else if (rVal.period) {
          periodPart = String(parseInt(rVal.period, 10) || 1);
        }
        normKey = `${datePart}_P${periodPart}`;
      }

      if (!mergedRecords[normKey]) {
        mergedRecords[normKey] = rVal;
      } else {
        mergedRecords[normKey] = {
          ...rVal,
          ...mergedRecords[normKey],
          students: smartMergeStudentsMap(mergedRecords[normKey].students, rVal.students)
        };
      }
    });
  };

  // 1. Process primary records_json and any chunked records_json_2, records_json_3, ..., records_chunks
  Object.keys(attData).forEach(key => {
    if (key === 'records_json' || key.startsWith('records_json_') || key === 'records_chunks') {
      const val = attData[key];
      if (val !== undefined && val !== null) {
        if (typeof val === 'object') {
          processRecordObject(val);
        } else if (typeof val === 'string' && val.trim() !== '') {
          try {
            const parsed = JSON.parse(val);
            processRecordObject(parsed);
          } catch (e) {
            console.warn(`Failed to parse ${key}:`, e);
          }
        }
      }
    }
  });

  // 2. Process records field if present (legacy)
  if (attData.records) {
    processRecordObject(attData.records);
  }

  // 3. Process alternative array/object fields
  ['dailyRecords', 'attendanceRecords', 'sessions', 'history', 'dates', 'recordsMap'].forEach(field => {
    if (attData[field]) {
      processRecordObject(attData[field]);
    }
  });

  // 4. Process any root keys containing period records
  Object.entries(attData).forEach(([key, val]) => {
    if (key.startsWith('_') || key.startsWith('records_json') || key === 'records' || key === 'records_chunks' || key === 'students') return;
    if (val && typeof val === 'object' && (val.students || val.period || key.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/))) {
      let datePart = '';
      const dMatch = key.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/);
      if (dMatch) datePart = normalizeDateStr(dMatch[1]);
      else if (val.date) datePart = normalizeDateStr(String(val.date));
      else if (val.attendanceDate) datePart = normalizeDateStr(String(val.attendanceDate));

      if (datePart) {
        let periodPart = "1";
        const pMatch = key.match(/_P(\d+)|_period_?(\d+)|_(\d+)$/i);
        if (pMatch) {
          periodPart = String(parseInt(pMatch[1] || pMatch[2] || pMatch[3] || "1", 10));
        } else if (val.period) {
          periodPart = String(parseInt(val.period, 10) || 1);
        }
        const normKey = `${datePart}_P${periodPart}`;
        if (!mergedRecords[normKey]) {
          mergedRecords[normKey] = val;
        } else {
          mergedRecords[normKey] = {
            ...val,
            ...mergedRecords[normKey],
            students: smartMergeStudentsMap(mergedRecords[normKey].students, val.students)
          };
        }
      }
    }
  });

  if (attData.students && typeof attData.students === 'object' && Object.keys(attData.students).length > 0) {
    const rawLegacyDate = attData._meta?.date || attData.date || attData.attendanceDate || attData._date;
    if (rawLegacyDate) {
      const legacyDate = normalizeDateStr(rawLegacyDate);
      const legacyKey = legacyDate.includes('_P') ? legacyDate : `${legacyDate}_P1`;
      if (!mergedRecords[legacyKey]) {
        mergedRecords[legacyKey] = {
          period: "1",
          totalHours: attData._meta?.totalHours || 1,
          students: attData.students,
          topicTaught: attData.topicTaught || attData._meta?.topicTaught || "",
          teachingAid: attData.teachingAid || attData._meta?.teachingAid || "",
          teachingMethodology: attData.teachingMethodology || attData._meta?.teachingMethodology || "",
          markedBy: attData.markedBy || attData._meta?.markedBy || ""
        };
      } else {
        mergedRecords[legacyKey].students = smartMergeStudentsMap(mergedRecords[legacyKey].students, attData.students);
      }
    }
  }

  return mergedRecords;
}

export function findRecordForPeriod(recordsObj, dateStr, periodVal) {
  if (!recordsObj || !dateStr || !periodVal) return null;
  const normTargetDate = normalizeDateStr(dateStr);
  const targetP = String(periodVal).trim();
  const exactKey = `${normTargetDate}_P${targetP}`;
  if (recordsObj[exactKey]) return recordsObj[exactKey];
  if (recordsObj[`${dateStr}_P${periodVal}`]) return recordsObj[`${dateStr}_P${periodVal}`];

  const keys = Object.keys(recordsObj);
  const match = keys.find(k => {
    const kDate = normalizeDateStr(k.split('_P')[0].split('_p')[0].split('_')[0]);
    if (kDate !== normTargetDate && !k.startsWith(dateStr) && !k.startsWith(normTargetDate)) return false;
    const m = k.match(/_+[pP](\d+)/i) || k.match(/_(\d+)$/);
    if (m && String(parseInt(m[1], 10)) === targetP) return true;
    const rest = k.replace(kDate, '').replace(/^[_ -]+/, '').toLowerCase();
    return rest === `p${targetP}` || rest === targetP || rest === `period${targetP}` || rest === `p0${targetP}`;
  });
  return match ? recordsObj[match] : null;
}

export function parseStudentAttendanceVal(val) {
  if (val === undefined || val === null) return null;

  if (typeof val === 'string') {
    const s = val.trim().toUpperCase();
    if (s === '-' || s === '—' || s === 'NA' || s === 'N/A' || s === 'NONE' || s === 'NOT_ENROLLED' || s === 'EXEMPT') {
      return { status: '-', hours: 0, isNA: true };
    }
    if (s === 'P' || s === 'PRESENT' || s === '1' || s === 'TRUE' || s === 'PR') return { status: 'P', hours: 1 };
    if (s === 'A' || s === 'ABSENT' || s === '0' || s === 'FALSE' || s === 'AB') return { status: 'A', hours: 0 };
    if (s === 'OD' || s === 'ON DUTY' || s === 'ONDUTY' || s === '-1') return { status: 'OD', hours: -1 };
    return { status: s || 'P', hours: 1 };
  }

  if (typeof val === 'number') {
    if (val > 0) return { status: 'P', hours: val };
    if (val === -1) return { status: 'OD', hours: -1 };
    return { status: 'A', hours: 0 };
  }

  if (typeof val === 'boolean') {
    return val ? { status: 'P', hours: 1 } : { status: 'A', hours: 0 };
  }

  if (typeof val === 'object') {
    let status = String(val.status || val.attendance || val.mark || val.val || val.value || '').trim().toUpperCase();
    let hours = typeof val.hours === 'number' ? val.hours : (typeof val.hours === 'string' ? parseInt(val.hours, 10) : undefined);

    if (status === '-' || status === '—' || status === 'NA' || status === 'N/A' || status === 'NONE' || status === 'NOT_ENROLLED' || status === 'EXEMPT' || val.isNA) {
      return {
        status: '-',
        hours: 0,
        isNA: true,
        topicTaught: val.topicTaught || val.topic || '',
        teachingAid: val.teachingAid || val.aid || '',
        teachingMethodology: val.teachingMethodology || val.methodology || ''
      };
    }

    if (val.isPresent !== undefined && !status) {
      status = val.isPresent ? 'P' : 'A';
    }
    if (val.present !== undefined && !status) {
      status = val.present ? 'P' : 'A';
    }
    if (val.absent !== undefined && !status) {
      status = val.absent ? 'A' : 'P';
    }
    if (val.od !== undefined && val.od && !status) {
      status = 'OD';
    }
    if (val.onDuty !== undefined && val.onDuty && !status) {
      status = 'OD';
    }

    if (status === 'PRESENT' || status === '1' || status === 'TRUE' || status === 'PR') status = 'P';
    if (status === 'ABSENT' || status === '0' || status === 'FALSE' || status === 'AB') status = 'A';
    if (status === 'ON DUTY' || status === 'ONDUTY' || status === '-1') status = 'OD';

    // No status signal and no hours at all (e.g. {} or {name} legacy entries):
    // this is NOT an attendance marking — return null so callers render '—'
    // instead of a false Absent.
    if (!status && hours === undefined) return null;

    // If status is 'P' (Present), hours must be at least 1!
    if (status === 'P') {
      hours = (hours !== undefined && !isNaN(hours) && hours > 0) ? hours : 1;
    } else if (status === 'OD') {
      hours = -1;
    } else if (status === 'A') {
      hours = 0;
    } else if (!status && hours !== undefined && !isNaN(hours)) {
      if (hours > 0) status = 'P';
      else if (hours === -1) status = 'OD';
      else status = 'A';
    }

    if (hours === undefined || isNaN(hours)) {
      if (status === 'P') hours = 1;
      else if (status === 'OD') hours = -1;
      else hours = 0;
    }
    if (!status) status = (hours > 0 ? 'P' : (hours === -1 ? 'OD' : 'A'));
    return {
      status,
      hours,
      topicTaught: val.topicTaught || val.topic || '',
      teachingAid: val.teachingAid || val.aid || '',
      teachingMethodology: val.teachingMethodology || val.methodology || ''
    };
  }

  return null;
}

export function getAllCandidateAttendanceDocIds({ programme, department, batch, academicYear, semester, subjectCode, legacyCodes = [], section = '' }) {
  if (!programme || !department || !batch || !subjectCode) return [];

  const norm = str => String(str || '').trim();
  const cleanKey = str => String(str || '').replace(/[.#$[\]]/g, '_');

  const semNum = String(semester || '').match(/\d+/)?.[0] || '1';
  const progKey = formatProgrammeKey(programme);
  const progCandidates = Array.from(new Set([
    progKey,
    cleanKey(programme),
    norm(programme),
    ...(/^UG$/i.test(progKey) || /undergraduate/i.test(programme) ? ['B.E.', 'B.Tech.', 'BE', 'BTech'] : []),
    ...(/^PG$/i.test(progKey) || /postgraduate/i.test(programme) ? ['M.E.', 'M.Tech.', 'MBA', 'MCA'] : [])
  ].filter(Boolean)));

  const deptNoDegreeRaw = stripDegreePrefixDynamic(department, [programme]);
  const deptClean = cleanKey(department);
  const deptNoDegree = cleanKey(deptNoDegreeRaw);
  const deptUnderscore = sanitizeKey(department);
  const deptNoDegreeUnderscore = sanitizeKey(deptNoDegreeRaw);
  let deptAcronym = '';
  const matchAcronym = department.match(/\(([^)]+)\)/);
  if (matchAcronym) {
    deptAcronym = cleanKey(matchAcronym[1]);
  } else {
    const words = deptNoDegreeRaw.split(/[\s&/_-]+/).filter(Boolean);
    if (words.length > 1) {
      deptAcronym = cleanKey(words.map(w => w[0]).join(''));
    }
  }
  const deptUnderscoreSingle = deptUnderscore.replace(/_+/g, '_');
  const deptCandidates = Array.from(new Set([
    deptClean,
    deptNoDegree,
    deptUnderscore,
    deptUnderscoreSingle,
    deptNoDegreeUnderscore,
    deptAcronym,
    deptAcronym.replace(/_/g, ''),
    deptAcronym.replace(/_/g, '&')
  ].filter(Boolean)));

  const batchClean = cleanKey(batch);
  const yearsMatch = String(batch).match(/(\d{4})\s*[-_]\s*(\d{2,4})/);
  const startYearMatch = String(batch).match(/\b(19\d{2}|20\d{2})\b/);
  const batchCandidates = new Set([
    batchClean,
    batchClean.replace(/_Batch_\([^)]+\)/i, '_Batch'),
    batchClean.replace(/_Batch/i, '')
  ].filter(Boolean));
  if (yearsMatch) {
    const by1 = yearsMatch[1];
    const rawBy2 = yearsMatch[2];
    const by2 = rawBy2.length === 2 ? `20${rawBy2}` : rawBy2;
    const shortBy2 = by2.slice(-2);
    batchCandidates.add(`${by1}-${by2}`);
    batchCandidates.add(`${by1}_${by2}`);
    batchCandidates.add(`${by1}-${shortBy2}`);
    batchCandidates.add(`${by1}_${shortBy2}`);
  }
  if (startYearMatch) {
    batchCandidates.add(startYearMatch[1]);
  }

  const ayClean = cleanKey(academicYear);
  const ayAlt = cleanKey(academicYear).replace(/-/g, '_');
  const ayCandidates = new Set([ayClean, ayAlt].filter(Boolean));
  const ayMatch = String(academicYear).match(/(\d{4})[-_/](\d{2,4})/);
  if (ayMatch) {
    const y1 = parseInt(ayMatch[1], 10);
    const rawY2 = ayMatch[2];
    const y2 = rawY2.length === 2 ? 2000 + parseInt(rawY2, 10) : parseInt(rawY2, 10);
    const shortY2 = String(y2).slice(-2);
    ayCandidates.add(`${y1}-${y2}`);
    ayCandidates.add(`${y1}_${y2}`);
    ayCandidates.add(`${y1}-${shortY2}`);
    ayCandidates.add(`${y1}_${shortY2}`);
    // Adjacent previous AY (vital for July semester transitions)
    ayCandidates.add(`${y1 - 1}-${y1}`);
    ayCandidates.add(`${y1 - 1}_${y1}`);
    ayCandidates.add(`${y1 - 1}-${String(y1).slice(-2)}`);
    ayCandidates.add(`${y1 - 1}_${String(y1).slice(-2)}`);
    // Adjacent next AY
    ayCandidates.add(`${y1 + 1}-${y2 + 1}`);
    ayCandidates.add(`${y1 + 1}_${y2 + 1}`);
    ayCandidates.add(`${y1 + 1}-${String(y2 + 1).slice(-2)}`);
  }
  // Allow empty AY for legacy doc IDs without academicYear
  ayCandidates.add('');

  const semCandidates = new Set([
    semNum,
    `Sem_${semNum}`,
    `Semester_${semNum}`,
    '' // allow empty semester for legacy doc IDs
  ]);

  const noSpaceSub = cleanKey(subjectCode).replace(/\s+/g, '');
  const spacedSubMatch = noSpaceSub.match(/^([A-Za-z]+)(\d+.*)$/);
  const spacedSubVariants = spacedSubMatch ? [`${spacedSubMatch[1]} ${spacedSubMatch[2]}`, `${spacedSubMatch[1]}_${spacedSubMatch[2]}`] : [];
  const subCodes = Array.from(new Set([
    cleanKey(subjectCode),
    noSpaceSub,
    cleanKey(subjectCode).replace(/\s+/g, '_'),
    ...spacedSubVariants,
    ...legacyCodes.map(cleanKey),
    ...legacyCodes.map(c => cleanKey(c).replace(/\s+/g, ''))
  ].filter(Boolean)));
  const secSuffixes = Array.from(new Set([
    section ? `_${cleanKey(section)}` : '',
    ''
  ]));

  const candidateIds = new Set();
  const canonicalSecSuffix = section ? `_${cleanKey(section)}` : '';

  // Extract all high-probability batch formats (full 4-digit range, 2-digit range, sanitized, raw)
  const primaryBatches = Array.from(new Set([
    batchClean,
    cleanKey(batch).replace(/\s+/g, '_'),
    yearsMatch ? `${yearsMatch[1]}-${yearsMatch[2].length === 2 ? `20${yearsMatch[2]}` : yearsMatch[2]}` : null,
    yearsMatch ? `${yearsMatch[1]}-${yearsMatch[2].length === 2 ? yearsMatch[2] : yearsMatch[2].slice(-2)}` : null,
    yearsMatch ? `${yearsMatch[1]}_${yearsMatch[2].length === 2 ? `20${yearsMatch[2]}` : yearsMatch[2]}` : null,
    batchClean.replace(/_Batch_\([^)]+\)/i, '_Batch'),
    batchClean.replace(/_Batch/i, '')
  ].filter(Boolean)));

  // Extract all high-probability department formats (clean, single underscore, double underscore, no degree, acronym)
  const primaryDepts = Array.from(new Set([
    deptClean,
    deptUnderscoreSingle,
    deptUnderscore,
    deptNoDegree,
    deptNoDegreeUnderscore,
    deptAcronym
  ].filter(Boolean)));

  const primarySecs = Array.from(new Set([
    canonicalSecSuffix,
    section ? `_${cleanKey(section).replace(/[-_]/g, '')}` : '',
    ''
  ]));

  // Prioritize primary combinations at the very front of candidateIds
  primaryBatches.forEach(b => {
    primaryDepts.forEach(d => {
      primarySecs.forEach(sec => {
        candidateIds.add(`${progKey}_${d}_${b}_${ayClean}_${semNum}_${cleanKey(subjectCode)}${sec}`);
      });
    });
  });

  progCandidates.forEach(p => {
    deptCandidates.forEach(d => {
      [...batchCandidates].forEach(b => {
        [...ayCandidates].forEach(ay => {
          [...semCandidates].forEach(s => {
            subCodes.forEach(sub => {
              secSuffixes.forEach(sec => {
                const parts = [p, d, b, ay, s, sub].filter(Boolean);
                candidateIds.add(`${parts.join('_')}${sec}`);
              });
            });
          });
        });
      });
    });
  });

  return Array.from(candidateIds);
}

/**
 * Parse a subject field that may be a JSON string or plain string.
 * Returns { code, name, category }.
 */
export function parseSubjectField(subject) {
  if (!subject) return { code: '', name: '', category: '' };
  const raw = String(subject).trim();
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object') {
      return {
        code: obj.code || obj.subject_code || '',
        name: obj.name || obj.subject_name || '',
        category: obj.category || ''
      };
    }
  } catch { /* not JSON */ }
  return { code: raw, name: '', category: '' };
}

/**
 * Format Question Paper Set display (e.g., "Set 1", "Set 2", "Set A").
 */
export function formatQPSetDisplay(qp) {
  if (!qp) return "Set 1";
  const s = qp.qp_set || qp.qpSet || qp.set || qp.selectedSet || qp.set_name || qp.setName;
  if (s && String(s).trim()) {
    const val = String(s).trim();
    return val.toLowerCase().startsWith('set') ? val : `Set ${val}`;
  }
  const idStr = String(qp.id || qp.docId || qp.compositeKey || "");
  const matchSet = idStr.match(/_Set_Set(\d+|[A-Z]+)/i) || idStr.match(/_Set_(\d+|[A-Z]+)/i) || idStr.match(/Set_(\d+|[A-Z]+)/i) || idStr.match(/Set(\d+|[A-Z]+)/i);
  if (matchSet && matchSet[1]) {
    return `Set ${matchSet[1]}`;
  }
  return "Set 1";
}

export function isWrittenTestQp(qp) {
  if (!qp) return false;
  const at = String(qp.assessment_type || qp.assessmentType || '').toLowerCase();
  if (at) {
    return at === 'exam' || at === 'written' || at === 'written test' || at === 'ia' || at.includes('ia') || at.includes('test');
  }
  const cat = String(qp.category || qp.selectedCategory || qp.selected_category || '').toLowerCase();
  if (cat) {
    if (/(assignment|activity|project|observation|record|survey|indirect|viva)/.test(cat)) return false;
    return true;
  }
  return true;
}

export function isMasterOrAdmin(role, email) {
  const r = String(role || '').toLowerCase().trim();
  const e = String(email || '').toLowerCase().trim();
  if (r.includes('master') || r.includes('admin') || r === 'super admin' || r === 'system admin') return true;
  if (e && (e.includes('admin') || e.includes('master'))) return true;
  return false;
}

export function getExamTag(s) {
  if (!s) return "";
  const str = String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (str.includes("ia1") || str.includes("cat1") || str.includes("internalassessment1")) return "ia1";
  if (str.includes("ia2") || str.includes("cat2") || str.includes("internalassessment2")) return "ia2";
  if (str.includes("ia3") || str.includes("cat3") || str.includes("internalassessment3")) return "ia3";
  if (str.includes("model")) return "model";
  if (str.includes("semester") || str.includes("endsem")) return "endsem";
  return str;
}

export function isSameExam(e1, e2) {
  if (!e1 || !e2) return false;
  if (String(e1).trim() === String(e2).trim()) return true;
  const tag1 = getExamTag(e1);
  const tag2 = getExamTag(e2);
  if (tag1 && tag2 && tag1 === tag2) return true;
  return false;
}

// Extract the regulation year embedded in an exam label, e.g.
// "IA 2 (AU - R2025)" → "2025". Returns "" when no regulation is present.
export function getExamRegYear(s) {
  const m = String(s || "").match(/R\s*(\d{4})/i);
  return m ? m[1] : "";
}

// Strict grouping key for an exam event: base tag + regulation year, e.g.
// "IA 2 (AU - R2025)" → "ia2__2025", "IA 2" → "ia2".
// Used so "IA 2 (AU - R2021)" and "IA 2 (AU - R2025)" NEVER collapse into one.
export function getExamGroupKey(s) {
  const tag = getExamTag(s) || String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const y = getExamRegYear(s);
  return y ? `${tag}__${y}` : tag;
}

// Strict exam-event matcher for the whole IA/QP flow (timetable authority).
// Same exam tag AND same regulation year when BOTH sides carry a regulation
// ("IA 2 (AU - R2021)" vs "IA 2 (AU - R2025)" → false: different exams).
// When EITHER side lacks a regulation (legacy docs / raw "IA 2"), falls back
// to base-tag equality so old saved timetables keep loading.
// Raw Firestore push-ids NEVER match each other (they carry no exam meaning);
// match by exam NAME, not by calendar event id.
export function isSameExamEvent(e1, e2) {
  if (!e1 || !e2) return false;
  if (String(e1).trim() === String(e2).trim()) return true;
  const y1 = getExamRegYear(e1);
  const y2 = getExamRegYear(e2);
  if (y1 && y2 && y1 !== y2) return false;
  const tag1 = getExamTag(e1);
  const tag2 = getExamTag(e2);
  if (tag1 && tag2 && tag1 === tag2) return true;
  return false;
}

// Single shared strict regulation matcher for the whole IA/QP flow.
// A syllabus/schedule document belongs to the target batch regulation when:
// exact match → AU-prefix-insensitive match → regulation-year match (R2025 vs R2021).
// Used by IAScheduleCreation, QPSetterAssignment, ExamCellQPReview and
// PrincipalIAScheduleView so every page resolves the SAME regulation subjects
// and no multi-regulation codes leak into one timetable.
export function matchRegulation(docReg, targetReg) {
  if (!targetReg) return true;
  if (!docReg) return false;

  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const dNorm = norm(docReg);
  const tNorm = norm(targetReg);
  if (dNorm === tNorm) return true;

  const dClean = dNorm.replace(/^au/, "");
  const tClean = tNorm.replace(/^au/, "");
  if (dClean === tClean) return true;

  const getRegYear = (str) => {
    const m = String(str).match(/R\s*(\d{4})/i) || String(str).match(/(19|20)\d{2}/);
    return m ? m[1] || m[0] : null;
  };
  const dYear = getRegYear(docReg);
  const tYear = getRegYear(targetReg);
  if (dYear && tYear) return dYear === tYear;

  return false;
}

export const cleanStudentId = (id) => String(id || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

export const findStudentValInRecord = (studentsObj, studentIds) => {
  if (!studentsObj) return undefined;
  if (!Array.isArray(studentIds) || studentIds.length === 0) return undefined;

  // 1. Direct key match
  for (const id of studentIds) {
    if (id && studentsObj[id] !== undefined) return studentsObj[id];
  }

  const cleanTargetIds = new Set(studentIds.map(cleanStudentId).filter(Boolean));
  if (cleanTargetIds.size === 0) return undefined;

  // 2. Categorized collections: present / absent / od (support both Arrays and Objects)
  const presentCol = studentsObj.present || studentsObj.presentees || studentsObj.p;
  const absentCol = studentsObj.absent || studentsObj.absentees || studentsObj.a;
  const odCol = studentsObj.od || studentsObj.onDuty || studentsObj.on_duty;

  const matchesCollection = (col) => {
    if (!col) return false;
    if (Array.isArray(col)) {
      return col.some(x => {
        if (!x) return false;
        if (typeof x === 'string' || typeof x === 'number') return cleanTargetIds.has(cleanStudentId(x));
        const reg = x.reg || x.regNo || x.registerNo || x.admNo || x.admissionNo || x.id || x.studentId || '';
        return cleanTargetIds.has(cleanStudentId(reg));
      });
    }
    if (typeof col === 'object') {
      return Object.entries(col).some(([k, v]) => {
        if (cleanTargetIds.has(cleanStudentId(k))) return true;
        if (v && typeof v === 'object') {
          const reg = v.reg || v.regNo || v.registerNo || v.admissionNo || v.admNo || v.id || v.studentId || '';
          return cleanTargetIds.has(cleanStudentId(reg));
        }
        return false;
      });
    }
    return false;
  };

  if (matchesCollection(presentCol)) return { status: 'P', hours: 1 };
  if (matchesCollection(absentCol)) return { status: 'A', hours: 0 };
  if (matchesCollection(odCol)) return { status: 'OD', hours: -1 };

  // Absentee-only collection: if absentCol is populated but presentCol is empty/omitted,
  // students not in the absent list were present in this conducted class!
  const hasAbsentCol = absentCol && ((Array.isArray(absentCol) && absentCol.length > 0) || (typeof absentCol === 'object' && Object.keys(absentCol).length > 0));
  const hasPresentCol = presentCol && ((Array.isArray(presentCol) && presentCol.length > 0) || (typeof presentCol === 'object' && Object.keys(presentCol).length > 0));
  if (hasAbsentCol && !hasPresentCol) {
    return { status: 'P', hours: 1 };
  }

  // 3. Array of student items (strings or objects)
  if (Array.isArray(studentsObj)) {
    const match = studentsObj.find(item => {
      if (!item) return false;
      if (typeof item === 'string' || typeof item === 'number') {
        return cleanTargetIds.has(cleanStudentId(item));
      }
      const itemReg = item.reg || item.regNo || item.registerNo || item.admNo || item.admissionNo || item.rollNo || item.id || item.studentId || '';
      return cleanTargetIds.has(cleanStudentId(itemReg));
    });
    if (match !== undefined) {
      if (typeof match === 'string' || typeof match === 'number') return { status: 'P', hours: 1 };
      return match;
    }
  }

  // 4. Object keys normalized & deep value check
  if (typeof studentsObj === 'object' && !Array.isArray(studentsObj)) {
    for (const [k, v] of Object.entries(studentsObj)) {
      if (cleanTargetIds.has(cleanStudentId(k))) return v;
      if (v && typeof v === 'object') {
        const innerReg = v.reg || v.regNo || v.registerNo || v.admNo || v.admissionNo || v.rollNo || v.id || v.studentId || '';
        if (innerReg && cleanTargetIds.has(cleanStudentId(innerReg))) return v;
      }
    }

    // Absentee-only map: if every recorded entry in studentsObj is Absent,
    // unlisted enrolled students were present!
    const entries = Object.entries(studentsObj).filter(([k]) => !k.startsWith('_') && k !== 'totalHours' && k !== 'period');
    if (entries.length > 0 && entries.every(([, v]) => {
      const s = String(typeof v === 'object' && v ? (v.status || v.attendance || '') : v).trim().toUpperCase();
      return s === 'A' || s === 'ABSENT' || s === '0' || v === 0 || (typeof v === 'object' && v?.hours === 0 && s !== '-');
    })) {
      return { status: 'P', hours: 1 };
    }
  }

  return undefined;
};

export const extractSubjectCodeFromDocId = (docId) => {
  if (!docId) return '';
  const parts = String(docId).split('_');
  const batchIdx = parts.findIndex(p => /^\d{4}-\d{4}$/.test(p));
  if (batchIdx >= 0 && batchIdx + 3 < parts.length) {
    return parts.slice(batchIdx + 3).join('_').replace(/_(Sec-\w+)$/, '');
  }
  return parts.slice(4).join('_');
};

/**
 * Shared canonical attendance processor for student views (Dashboard and Attendance page).
 * Guarantees 100% synchronized attendance percentages, exactly up to 8 periods/day,
 * and correct '-' isolation for parallel/elective subjects.
 */
export function calculateStudentAttendanceOverview({
  attDocs = [],
  enrolMap = {},
  studentIds = [],
  studentSection = '',
  joiningDate = '',
  facultyUidMap = {},
  facultyNames = {},
  timetableFacultyMap = {},
  subjectNames = {},
  maxPeriodsPerDay = 8
}) {
  const cleanTargetIds = new Set(studentIds.map(cleanStudentId).filter(Boolean));
  const studentSectionNorm = (studentSection || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

  // 1. Collect raw entries
  const rawEntries = [];
  attDocs.forEach(docSnap => {
    const id = docSnap.id || docSnap._id || '';
    if (!id) return;
    const data = typeof docSnap.data === 'function' ? docSnap.data() : docSnap;
    const records = getAttendanceRecords(data);
    if (!records || Object.keys(records).length === 0) return;

    const subjectCode = extractSubjectCodeFromDocId(id);

    // Section matching check: If attendance doc is for another section, check enrollment
    const docSecMatch = id.match(/_(Sec-[A-Za-z0-9]+)/i);
    const docSecNorm = docSecMatch ? docSecMatch[1].replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : '';

    // Extract enrollment key for this doc
    const parts = id.split('_');
    const batchIdx = parts.findIndex(p => /^\d{4}-\d{4}$/.test(p));
    let enrolKey = '';
    if (batchIdx >= 0 && batchIdx + 2 < parts.length) {
      const bKey = parts[batchIdx];
      const ayKey = parts[batchIdx + 1];
      const semNum = parts[batchIdx + 2];
      enrolKey = `${parts[0]}_${parts[1]}_${sanitizeKey(bKey)}_${sanitizeKey(ayKey)}_${semNum}_${sanitizeKey(subjectCode)}`;
    }

    const enrolledSet = enrolKey ? enrolMap[enrolKey] : null;
    const isExplicitlyEnrolled = enrolledSet && [...cleanTargetIds].some(sid => enrolledSet.has(sid));

    // If doc is for a different section and student is not explicitly enrolled in course_enrolments, skip doc
    if (docSecNorm && studentSectionNorm && docSecNorm !== studentSectionNorm && !isExplicitlyEnrolled) {
      return;
    }

    Object.entries(records).forEach(([key, rec]) => {
      let dateStr = '';
      let period = 1;
      const m = key.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})_+[pP](\d+)/i);
      if (m) {
        dateStr = normalizeDateStr(m[1]);
        period = parseInt(m[2], 10);
      } else {
        const dOnly = key.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/);
        if (dOnly) {
          dateStr = normalizeDateStr(dOnly[1]);
          period = parseInt(rec?.period, 10) || 1;
        }
      }
      if (!dateStr) return;

      // Lateral entry / joining date check: classes before joining date are skipped
      if (joiningDate && dateStr < joiningDate) return;

      const rawH = findStudentValInRecord(rec?.students, studentIds);
      const parsedVal = parseStudentAttendanceVal(rawH);

      let status = '-';
      if (parsedVal) {
        if (parsedVal.status === '-' || parsedVal.isNA || parsedVal.status === '—') {
          status = '-';
        } else if (parsedVal.status === 'OD' || parsedVal.hours === -1) {
          status = 'OD';
        } else if (parsedVal.status === 'P' || parsedVal.hours > 0) {
          status = 'P';
        } else if (parsedVal.status === 'A' || parsedVal.hours === 0) {
          status = 'A';
        } else {
          status = 'P';
        }
      } else if (rawH === undefined) {
        // If other students were marked in this doc, but this student was not in students map:
        // Student does not belong to this elective/parallel subject -> status '-'
        if (rec?.students && Object.keys(rec.students).length > 0) {
          status = '-';
        } else {
          const isMatchSec = !docSecNorm || (studentSectionNorm && docSecNorm === studentSectionNorm);
          if (isMatchSec || isExplicitlyEnrolled) {
            status = 'P';
          } else {
            return;
          }
        }
      }

      rawEntries.push({
        docId: id,
        subjectCode,
        dateStr,
        period,
        recordKey: key,
        status,
        markedBy: rec?.markedBy || '',
        isEvent: rec?.isEvent || false,
        eventName: rec?.eventName || '',
        enrolKey,
        isExplicitlyEnrolled
      });
    });
  });

  // Filter entries by course enrollment when enrollment docs exist
  const filteredEntries = rawEntries.filter(e => {
    if (e.enrolKey && enrolMap[e.enrolKey]) {
      return [...cleanTargetIds].some(id => enrolMap[e.enrolKey].has(id));
    }
    return true;
  });

  // Dedup SAME subject records ONLY (in case sectioned + unsectioned docs exist for same subject/period)
  const entriesBySubjRecord = {};
  filteredEntries.forEach(e => {
    const uniqueSubjKey = `${e.subjectCode}_${e.recordKey}`;
    if (!entriesBySubjRecord[uniqueSubjKey]) entriesBySubjRecord[uniqueSubjKey] = [];
    entriesBySubjRecord[uniqueSubjKey].push(e);
  });

  const resolvedEntries = [];
  Object.values(entriesBySubjRecord).forEach(group => {
    if (group.length === 1) {
      resolvedEntries.push(group[0]);
    } else {
      const best = group.find(e => e.docId.includes(`_${studentSection}`)) || group[0];
      resolvedEntries.push(best);
    }
  });

  // 1. Calculate subject-wise attendance (ONLY count classes where status !== '-')
  const subjectStats = {};
  resolvedEntries.forEach(entry => {
    if (entry.isEvent) return;

    if (!subjectStats[entry.subjectCode]) {
      subjectStats[entry.subjectCode] = {
        docId: entry.docId,
        subjectCode: entry.subjectCode,
        totalClasses: 0,
        attended: 0,
        odCount: 0,
        markedBy: entry.markedBy || ''
      };
    } else if (!subjectStats[entry.subjectCode].markedBy && entry.markedBy) {
      subjectStats[entry.subjectCode].markedBy = entry.markedBy;
    }
    // '-' means student did not take this subject/period -> do NOT increment totalClasses or absent
    if (entry.status !== '-') {
      subjectStats[entry.subjectCode].totalClasses += 1;
      if (entry.status === 'P') subjectStats[entry.subjectCode].attended += 1;
      if (entry.status === 'OD') subjectStats[entry.subjectCode].odCount += 1;
    }
  });

  const subjects = [];
  Object.values(subjectStats).forEach(s => {
    // If 0 classes conducted for this student in this subject (e.g. other elective/parallel subject), omit from active table
    if (s.totalClasses === 0) return;
    const effectiveClasses = Math.max(0, s.totalClasses - s.odCount);
    const pct = effectiveClasses > 0 ? (s.attended / effectiveClasses) * 100 : (s.odCount > 0 ? 100 : 0);
    const odPct = s.totalClasses > 0 ? (s.odCount / s.totalClasses) * 100 : 0;
    const facultyUid = facultyUidMap[s.subjectCode] || s.markedBy || '';
    const resolvedFaculty = timetableFacultyMap[s.subjectCode] || (facultyUid ? (facultyNames[facultyUid] || '') : '');
    subjects.push({
      docId: s.docId,
      subjectCode: s.subjectCode,
      subjectName: subjectNames[s.subjectCode] || '',
      facultyName: resolvedFaculty || '—',
      totalClasses: s.totalClasses,
      attended: s.attended,
      odCount: s.odCount,
      percentage: pct,
      odPercentage: odPct,
    });
  });

  subjects.sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));

  // 2. Resolve date-wise rows per period slot (strictly capped at maxPeriodsPerDay = 8):
  // When parallel subjects occur in the same period, select the student's active subject ('P', 'A', 'OD') over '-'
  // If period > 8 (e.g. legacy P9 from timetable lunch-break shift), clamp to at most 8
  const datePeriodMap = {};
  resolvedEntries.forEach(entry => {
    if (!datePeriodMap[entry.dateStr]) datePeriodMap[entry.dateStr] = {};
    let p = parseInt(entry.period, 10) || 1;
    if (p > maxPeriodsPerDay) {
      p = maxPeriodsPerDay;
    }
    if (!datePeriodMap[entry.dateStr][p]) datePeriodMap[entry.dateStr][p] = [];
    datePeriodMap[entry.dateStr][p].push(entry);
  });

  const allRows = [];
  Object.entries(datePeriodMap).forEach(([dateStr, periodGroups]) => {
    const sortedPeriodNums = Object.keys(periodGroups).map(Number).sort((a, b) => a - b);
    sortedPeriodNums.forEach(p => {
      const group = periodGroups[p];
      let chosen = group[0];
      if (group.length > 1) {
        // 1. Prefer enrolled subject
        const enrolled = group.find(e => e.isExplicitlyEnrolled);
        // 2. Prefer active attendance ('P', 'A', 'OD') over exempt / other elective ('-')
        const active = group.find(e => e.status === 'P' || e.status === 'A' || e.status === 'OD');
        chosen = enrolled || active || group[0];
      }

      if (chosen.status === '-' && group.length > 1) {
        const active = group.find(e => e.status !== '-');
        if (active) chosen = active;
      }

      const isAttended = (chosen.status === 'P');
      const assignedUid = facultyUidMap[chosen.subjectCode];
      const resolvedRowFaculty = timetableFacultyMap[chosen.subjectCode] ||
        ((assignedUid && facultyNames[assignedUid])
          ? facultyNames[assignedUid]
          : (chosen.markedBy && facultyNames[chosen.markedBy])
            ? facultyNames[chosen.markedBy]
            : (facultyUidMap[chosen.subjectCode] ? facultyNames[facultyUidMap[chosen.subjectCode]] : ''));

      if (chosen.isEvent) {
        allRows.push({
          date: dateStr,
          subject: '-',
          period: p,
          present: isAttended,
          status: chosen.status,
          isEvent: true,
          subjectName: chosen.eventName || '',
          facultyName: chosen.markedBy && facultyNames[chosen.markedBy] ? facultyNames[chosen.markedBy] : (chosen.markedBy || '')
        });
      } else {
        allRows.push({
          date: dateStr,
          subject: chosen.subjectCode,
          period: p,
          present: isAttended,
          status: chosen.status,
          isEvent: false,
          markedBy: chosen.markedBy,
          subjectName: subjectNames[chosen.subjectCode] || '',
          facultyName: resolvedRowFaculty || '—'
        });
      }
    });
  });

  allRows.sort((a, b) => b.date.localeCompare(a.date) || a.period - b.period);

  // 3. Overall attendance metrics
  const total = subjects.reduce((s, r) => s + r.totalClasses, 0);
  const present = subjects.reduce((s, r) => s + r.attended, 0);
  const totalOd = subjects.reduce((s, r) => s + r.odCount, 0);
  const overallEffective = Math.max(0, total - totalOd);
  const overallPercentage = overallEffective > 0 ? (present / overallEffective) * 100 : (totalOd > 0 ? 100 : 0);

  return {
    subjects,
    dateWiseRows: allRows,
    totalClasses: total,
    totalPresent: present,
    totalOd,
    overallPercentage
  };
}

/**
 * Extracts Register Number and Admission Number aliases for a student entry inside a `students` document.
 */
export function resolveStudentIdsFromDocEntry(docData, key, val) {
  const safeData = (docData && typeof docData === 'object') ? docData : {};
  const regNosMap = safeData._regNos || {};
  const studentDataMap = safeData._student_data || {};
  const extra = (studentDataMap[key] && typeof studentDataMap[key] === 'object') ? studentDataMap[key] : {};
  const rawObj = (val && typeof val === 'object') ? val : {};

  const regNo = String(
    regNosMap[key] ||
    extra.regNo || extra.registerNo || extra.registerNumber || extra.reg_no || extra.universityRegNo ||
    rawObj.regNo || rawObj.registerNo || rawObj.registerNumber || rawObj.reg_no || rawObj.universityRegNo ||
    ''
  ).trim();

  const admissionNo = String(extra.admissionNo || rawObj.admissionNo || '').trim();
  const rollNo = String(extra.rollNo || rawObj.rollNo || '').trim();
  const admNo = String(admissionNo || extra.admNo || rawObj.admNo || rollNo || key || '').trim();
  const uid = String(extra.uid || rawObj.uid || '').trim();

  const bySem = {};
  if (safeData._statusBySem && typeof safeData._statusBySem === 'object') {
    Object.entries(safeData._statusBySem).forEach(([semKey, map]) => {
      if (map && typeof map === 'object' && map[key] !== undefined) {
        bySem[semKey] = map[key];
      }
    });
  }
  const byAY = {};
  if (safeData._statusByAY && typeof safeData._statusByAY === 'object') {
    Object.entries(safeData._statusByAY).forEach(([ayKey, map]) => {
      if (map && typeof map === 'object' && map[key] !== undefined) {
        byAY[ayKey] = map[key];
      }
    });
  }
  const statusMeta = {
    globalStatus: safeData._status?.[key],
    inactiveFromSem: safeData._inactiveFromSem?.[key],
    bySem,
    byAY
  };

  return { regNo, admNo, admissionNo, rollNo, uid, rawObj, statusMeta };
}

/**
 * Checks whether a student is marked inactive for the given academic year and/or semester,
 * matching the precedence used by Reports, MarkEntry, and Attendance.
 */
export function isStudentInactiveForPeriod(statusMeta, academicYear = '', semester = '') {
  if (!statusMeta) return false;
  const selSemNum = semester ? (parseInt(String(semester).replace(/\D/g, ''), 10) || null) : null;
  const semKey = (academicYear && selSemNum != null) ? `${academicYear}_${selSemNum}` : null;

  if (selSemNum != null && statusMeta.inactiveFromSem != null && Number(selSemNum) >= Number(statusMeta.inactiveFromSem)) {
    return true;
  }
  if (semKey && statusMeta.bySem && statusMeta.bySem[semKey] !== undefined) {
    return statusMeta.bySem[semKey] === 'inactive' || statusMeta.bySem[semKey] === false;
  }
  if (academicYear && statusMeta.byAY && statusMeta.byAY[academicYear] !== undefined) {
    return statusMeta.byAY[academicYear] === 'inactive' || statusMeta.byAY[academicYear] === false;
  }
  if (statusMeta.globalStatus === 'inactive' || statusMeta.globalStatus === false) {
    return true;
  }
  return false;
}

/**
 * Builds the IA Consolidation candidate student map and resolves each student's University Register Number
 * across `students` metadata (`_regNos`, `_student_data`, raw fields), `student_section_index`,
 * scoped `student_index`, and student `users` records while preserving `admNo` for marks lookup.
 */
export async function buildIaCandidateStudentsMap({
  db,
  sectionStudents = [],
  reportBatch = '',
  reportSection = '',
  reportAcademicYear = '',
  reportSemester = '',
  department = '',
  allStudentNames = {}
}) {
  const filtered = (sectionStudents || []).filter(st => {
    if (!st || (!st.reg && !st.admNo)) return false;
    if (reportBatch && st.batch !== reportBatch) return false;
    if (reportSection) {
      const stSec = st.docId?.split('_').find(p => p.startsWith('Sec-'));
      if (stSec && stSec !== reportSection) return false;
    }
    if (isStudentInactiveForPeriod(st.statusMeta, reportAcademicYear, reportSemester)) return false;
    return true;
  });

  const docIds = new Set();
  const stripSecSuffix = (id) => String(id || '').replace(/_(Sec-[A-Za-z0-9]+|Section-[A-Za-z0-9]+)$/i, '');
  filtered.forEach(st => {
    if (st.docId) {
      docIds.add(st.docId);
      const baseId = stripSecSuffix(st.docId);
      if (baseId && baseId !== st.docId) docIds.add(baseId);
    }
  });

  const secIndexByDocId = {};
  if (db && docIds.size > 0) {
    try {
      const idList = Array.from(docIds);
      const snaps = await Promise.allSettled(idList.map(id => getDoc(doc(db, 'student_section_index', id))));
      snaps.forEach((res, i) => {
        if (res.status === 'fulfilled' && res.value?.exists()) {
          secIndexByDocId[idList[i]] = res.value.data() || {};
        }
      });
    } catch {
      // Non-fatal: proceed with in-memory student metadata
    }
  }

  const pickSecEntry = (docId, key) => {
    const candidates = [secIndexByDocId[docId], secIndexByDocId[stripSecSuffix(docId)]].filter(Boolean);
    const normKey = String(key || '').trim().toUpperCase();
    for (const mapObj of candidates) {
      if (mapObj[key] && typeof mapObj[key] === 'object') return mapObj[key];
      const byAdm = Object.values(mapObj).find(
        v => v && typeof v === 'object' && String(v.admissionNo || v.admNo || '').trim().toUpperCase() === normKey
      );
      if (byAdm) return byAdm;
    }
    return {};
  };

  const studentMap = new Map();
  const missingRegKeys = [];

  filtered.forEach(st => {
    const key = st.reg || st.admNo || '';
    if (!key) return;
    const secEntry = pickSecEntry(st.docId, key);
    const resolvedRegNo = String(
      st.regNo ||
      secEntry.regNo || secEntry.registerNo || secEntry.reg_no || secEntry.universityRegNo ||
      st.raw?.regNo || st.raw?.registerNo || st.raw?.reg_no || st.raw?.universityRegNo ||
      ''
    ).trim();

    const entry = {
      reg: st.reg || '',
      regNo: resolvedRegNo,
      admNo: st.admNo || secEntry.admissionNo || st.admissionNo || st.rollNo || st.reg || '',
      admissionNo: st.admissionNo || secEntry.admissionNo || '',
      rollNo: st.rollNo || '',
      uid: st.uid || '',
      name: st.name || allStudentNames[st.reg] || secEntry.name || '',
      batch: st.batch || '',
      section: st.docId?.split('_').find(p => p.startsWith('Sec-')) || '',
      docId: st.docId || ''
    };
    studentMap.set(key, entry);
    if (!resolvedRegNo) missingRegKeys.push({ key, entry });
  });

  // Fallback: check scoped student_index & users only for students still missing regNo
  if (db && missingRegKeys.length > 0) {
    try {
      const idxResults = await Promise.allSettled(
        missingRegKeys.map(({ key }) => getDoc(doc(db, 'student_index', sanitizeKey(key))))
      );
      const stillMissing = [];
      const normStr = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

      idxResults.forEach((res, i) => {
        const { key, entry } = missingRegKeys[i];
        if (res.status === 'fulfilled' && res.value?.exists()) {
          const idx = res.value.data() || {};
          const candReg = String(idx.universityRegNo || idx.regNo || idx.registerNo || '').trim();
          const sameDoc = idx.studentDocId && entry.docId && idx.studentDocId === entry.docId;
          const deptOk = !idx.department || !department || isDeptMatch(idx.department, department);
          const batchOk = !idx.batch || !entry.batch || idx.batch === entry.batch;
          const nameOk = !idx.name || !entry.name || normStr(idx.name) === normStr(entry.name);
          if (candReg && candReg !== key && (sameDoc || (deptOk && batchOk && nameOk))) {
            entry.regNo = candReg;
            return;
          }
        }
        stillMissing.push({ key, entry });
      });

      if (stillMissing.length > 0) {
        const uSnap = await getDocs(query(collection(db, 'users'), where('role', '==', 'student'))).catch(() => null);
        if (uSnap && !uSnap.empty) {
          const byAdm = new Map();
          uSnap.forEach(uDoc => {
            const u = uDoc.data() || {};
            const adm = String(u.admissionNo || u.admNo || '').trim().toUpperCase();
            const rNo = String(u.universityRegNo || u.regNo || u.registerNo || '').trim();
            if (!adm || !rNo || rNo.toUpperCase() === adm) return;
            if (department && u.department && !isDeptMatch(u.department, department)) return;
            if (!byAdm.has(adm)) byAdm.set(adm, []);
            byAdm.get(adm).push({ regNo: rNo, batch: u.batch || '', name: u.name || u.displayName || '' });
          });

          stillMissing.forEach(({ key, entry }) => {
            const cands = byAdm.get(String(entry.admNo || key).trim().toUpperCase()) || [];
            const match = cands.find(c =>
              (!c.batch || !entry.batch || c.batch === entry.batch) &&
              (!c.name || !entry.name || normStr(c.name) === normStr(entry.name))
            ) || (cands.length === 1 && (!cands[0].batch || !entry.batch || cands[0].batch === entry.batch) ? cands[0] : null);
            if (match?.regNo) entry.regNo = match.regNo;
          });
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return studentMap;
}

/**
 * Resolves the handling faculty name(s) per subject strictly scoped to the selected class
 * (programme, department, batch, academicYear, semester, section) from `subject_assignments`.
 */
export async function resolveIaClassFacultyMap({
  db,
  department = '',
  programme = '',
  batch = '',
  academicYear = '',
  semester = '',
  section = '',
  parseSubjectCode
}) {
  const facultyMap = {};
  if (!db) return facultyMap;

  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const selSemNum = semester ? (parseInt(String(semester).replace(/\D/g, ''), 10) || null) : null;
  const targetProgNorm = norm(formatProgrammeKey(programme) || programme);
  const targetBatchStart = String(batch || '').match(/(19|20)\d{2}/)?.[0] || '';
  const targetAYNorm = norm(academicYear);
  const targetSecNorm = norm(section);
  const targetSecShort = targetSecNorm.replace(/^sec(?:tion)?/, '');

  try {
    const [assignSnap, userSnap] = await Promise.all([
      getDocs(collection(db, 'subject_assignments')),
      getDocs(collection(db, 'users'))
    ]);

    const userNames = {};
    userSnap.forEach(d => {
      const ud = d.data() || {};
      userNames[d.id] = ud.facultyName || ud.displayName || ud.name || '';
    });

    const exactFacultySets = {};
    const baseFallbackSets = {};

    const addFaculty = (bucket, sCode, name) => {
      if (!sCode || !name) return;
      if (!bucket[sCode]) bucket[sCode] = new Set();
      bucket[sCode].add(name);
    };

    assignSnap.forEach(d => {
      const data = d.data() || {};
      const docId = d.id;

      // 1. Programme scope (when explicitly stored in _meta.programme)
      if (targetProgNorm && data._meta?.programme && norm(data._meta.programme) !== targetProgNorm) {
        return;
      }

      // 2. Department scope (dynamic via departmentRegistry)
      if (department) {
        const deptMatched = isDeptMatch(docId, department) ||
          (data._meta?.department && isDeptMatch(data._meta.department, department));
        if (!deptMatched) return;
      }

      // Strip trailing section suffix for batch/AY/semester matching
      const secMatch = docId.match(/(?:^|_)(Sec-[A-Za-z0-9]+|Section-[A-Za-z0-9]+)$/i);
      const docSec = secMatch ? secMatch[1] : '';
      const idWithoutSec = secMatch ? docId.slice(0, secMatch.index) : docId;

      // 3. Academic Year scope (supports 2026-2027, 2026_2027, 2026-27 regardless of batch format)
      if (targetAYNorm) {
        const ayMatchParts = String(academicYear || '').match(/(\d{4})[-_/](\d{2,4})/);
        const ayVariants = [norm(academicYear)];
        if (ayMatchParts) {
          const y1 = ayMatchParts[1];
          const y2Full = ayMatchParts[2].length === 2 ? `20${ayMatchParts[2]}` : ayMatchParts[2];
          const y2Short = y2Full.slice(-2);
          ayVariants.push(`${y1}${y2Full}`, `${y1}${y2Short}`);
        }
        const idNorm = norm(idWithoutSec);
        const hasTargetAY = ayVariants.some(v => v && idNorm.includes(v));
        const metaAY = data._meta?.academicYear || data._meta?.academic_year || '';
        const metaHasTargetAY = metaAY && ayVariants.includes(norm(metaAY));
        if (!hasTargetAY && !metaHasTargetAY) return;
      }

      // 4. Batch scope (supports "2026-2030", "26 Batch (2026-30)", "2026-30", etc.)
      if (batch) {
        const batchNorm = norm(batch);
        const idNorm = norm(idWithoutSec);
        const batchMeta = data._meta?.batch || '';
        const batchEndMatch = String(batch || '').match(/\d{4}\s*[-_]\s*(\d{2,4})/);
        const batchEnd2 = batchEndMatch ? batchEndMatch[1].slice(-2) : '';
        const batchVariants = [batchNorm];
        if (targetBatchStart && batchEnd2) {
          batchVariants.push(`${targetBatchStart}20${batchEnd2}`, `${targetBatchStart}${batchEnd2}`);
        }
        const batchMatched = batchVariants.some(v => v && idNorm.includes(v)) ||
          (batchMeta && (norm(batchMeta) === batchNorm || (targetBatchStart && batchMeta.includes(targetBatchStart))));
        if (!batchMatched) return;
      }

      // 5. Semester scope (trailing number/token in idWithoutSec, e.g. "_1" or "_1st_Semester")
      if (selSemNum != null) {
        const tailMatch = idWithoutSec.match(/_(\d+)(?:st|nd|rd|th)?(?:_Semester)?$/i) || idWithoutSec.match(/_Sem(?:ester)?_?(\d+)$/i);
        const docSemNum = tailMatch ? parseInt(tailMatch[1], 10) : (data._meta?.semester ? parseInt(String(data._meta.semester).replace(/\D/g, ''), 10) : null);
        if (docSemNum != null && docSemNum !== selSemNum) return;
      }

      // 6. Section scope
      const docSecNorm = norm(docSec);
      const docSecShort = docSecNorm.replace(/^sec(?:tion)?/, '');
      let isBaseFallback = false;
      if (targetSecNorm) {
        if (!docSecNorm) {
          isBaseFallback = true;
        } else if (docSecNorm !== targetSecNorm && docSecShort !== targetSecShort) {
          return;
        }
      }

      const targetBucket = isBaseFallback ? baseFallbackSets : exactFacultySets;
      Object.entries(data).forEach(([uid, subs]) => {
        if (Array.isArray(subs) && userNames[uid]) {
          subs.forEach(s => {
            const rawCode = parseSubjectCode ? parseSubjectCode(s) : String(s || '').trim();
            if (rawCode) {
              const cleanCode = String(rawCode).trim();
              addFaculty(targetBucket, cleanCode, userNames[uid]);
              const upperCode = cleanCode.toUpperCase();
              if (upperCode !== cleanCode) addFaculty(targetBucket, upperCode, userNames[uid]);
            }
          });
        }
      });
    });

    Object.entries(exactFacultySets).forEach(([code, nameSet]) => {
      if (nameSet.size > 0) facultyMap[code] = Array.from(nameSet).join(', ');
    });
    Object.entries(baseFallbackSets).forEach(([code, nameSet]) => {
      if (!facultyMap[code] && nameSet.size > 0) {
        facultyMap[code] = Array.from(nameSet).join(', ');
      }
    });
  } catch (err) {
    console.warn('Faculty map resolution error:', err);
  }

  return facultyMap;
}

/**
 * Draws the 5-role official signature footer at the bottom of the IA Consolidation PDF report.
 */
export function drawIaReportSignatures(doc, margin = 8) {
  if (!doc) return;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let sigY = (doc.lastAutoTable?.finalY || 40) + 18;

  if (sigY + 12 > pageHeight - margin) {
    doc.addPage();
    sigY = margin + 22;
  }

  const roles = ['Class Incharge', 'Academic Coordinator', 'HOD', 'Vice Principal', 'Principal'];
  const contentWidth = pageWidth - margin * 2;
  const colWidth = contentWidth / roles.length;

  doc.setDrawColor(120, 120, 120);
  doc.setLineWidth(0.25);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 41, 59);

  roles.forEach((label, idx) => {
    const centerX = margin + colWidth * idx + colWidth / 2;
    const lineHalf = Math.min(16, colWidth * 0.38);
    doc.line(centerX - lineHalf, sigY, centerX + lineHalf, sigY);
    doc.text(label, centerX, sigY + 4.5, { align: 'center' });
  });
}






