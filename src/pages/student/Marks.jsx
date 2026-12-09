import React, { useState, useEffect, useMemo } from "react";
import { db, auth } from "../../firebase";
import { doc, collection, getDoc, getDocs } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { FileText, AlertCircle, Loader2, Calendar, BookOpen, ChevronDown, ChevronUp, CheckCircle2, Clock, Award, Layers, Table2, LayoutGrid } from "lucide-react";
import {
  getCachedStudentProfile,
  setCachedStudentProfile,
  getCachedStudentIndex,
  fetchScopedMarksDocs,
  getCachedSyllabus,
  getCachedRegulation
} from "../../lib/studentSession";
import {
  sanitizeKey,
  formatProgrammeKey,
  getOrdinal,
  findStudentValInRecord,
  stripDegreePrefixDynamic
} from "../../lib/utils";
import { fetchAllCourseNamesMap } from "../../utils/courseUtils";

const normPunct = (s) => (s || "").toString().toLowerCase().replace(/[^a-z0-9]/g, "");

const parseSubjectCodeKey = (raw) => {
  if (!raw) return "";
  let candidate = raw;
  if (typeof raw === "object" && raw !== null) {
    candidate = raw.code || raw.CODE || raw.subjectCode || raw.courseCode || raw.subject_code || raw.course_code || raw.subject || raw.course || raw.id || "";
  }
  let s = String(candidate || "").trim();
  if (!s) return "";
  if (s.startsWith("{") && s.endsWith("}")) {
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed === "object") {
        const inner = parsed.code || parsed.CODE || parsed.subjectCode || parsed.courseCode || parsed.subject_code || parsed.course_code || parsed.subject || parsed.course || parsed.id;
        if (inner) s = String(inner).trim();
      }
    } catch { /* ignore */ }
  }
  const m = s.match(/CODE([A-Z0-9]+)NAME/i);
  if (m) s = m[1];
  else {
    s = s.split(" - ")[0].split(" — ")[0].split(":")[0].trim();
    const spaced = s.match(/^([A-Z]{2,}\s+\d+[A-Z0-9]*)/i);
    s = spaced ? spaced[1].trim() : s.split(/\s+/)[0];
  }
  const clean = s.toUpperCase().trim();
  if (/^[{\["']/.test(clean) || clean.includes("OBJECT") || clean.includes("{") || clean.includes("}") || clean.includes('"')) {
    return "";
  }
  return clean;
};

const deriveSemesterNumber = (semStr) => {
  if (!semStr) return "";
  const m = String(semStr).match(/\d+/);
  return m ? String(parseInt(m[0], 10)) : String(semStr).trim();
};

const yearStartOf = (s) => String(s || "").match(/(19|20)\d{2}/)?.[0] || "";

const isBatchMatch = (a, b) => {
  if (!a || !b) return true;
  if (normPunct(a) === normPunct(b)) return true;
  const ya = yearStartOf(a);
  const yb = yearStartOf(b);
  return !!ya && !!yb && ya === yb;
};

const isDeptMatch = (a, b) => {
  if (!a || !b) return true;
  const na = normPunct(a);
  const nb = normPunct(b);
  if (na === nb) return true;
  const sa = normPunct(stripDegreePrefixDynamic(a));
  const sb = normPunct(stripDegreePrefixDynamic(b));
  return !!sa && !!sb && (sa === sb || sa.includes(sb) || sb.includes(sa));
};

// Compute the student's actual semester number for a semester_config entry
// using (academicYearStart - batchStart) * 2 + (Even ? 2 : 1), because
// semester_config.semesterNumber may hold the highest batch's semester in batch[].
const resolveStudentSemNumber = (cfg, batchStr) => {
  if (!cfg) return "";
  const bStart = Number(yearStartOf(batchStr));
  const ayStart = Number(yearStartOf(cfg.academicYear));
  if (bStart && ayStart && ayStart >= bStart) {
    const isEven = String(cfg.semesterType || "").toLowerCase() === "even"
      || (cfg.semesterNumber && Number(cfg.semesterNumber) % 2 === 0);
    return String((ayStart - bStart) * 2 + (isEven ? 2 : 1));
  }
  return deriveSemesterNumber(cfg.semesterNumber);
};

const isAyMatch = (a, b) => {
  if (!a || !b) return true;
  const na = normPunct(a);
  const nb = normPunct(b);
  if (na === nb) return true;
  const ya = yearStartOf(a);
  const yb = yearStartOf(b);
  return !!ya && !!yb && ya === yb;
};

const isFirestoreKey = (str) => {
  if (!str) return false;
  const s = String(str).trim();
  return s.startsWith("-") || (/^[a-zA-Z0-9_-]{16,}$/.test(s) && !s.includes(" ") && !/^(IA|CIA|Exam|Assignment)/i.test(s));
};

const extractMarksDocMeta = (d) => {
  if (!d) return {};
  const data = typeof d.data === "function" ? d.data() : (d || {});
  const m = data._meta || {};
  const qm = data.qpaper_meta || {};

  return {
    programme: data.programme || m.programme || qm.programme || "",
    department: data.department || m.department || qm.department || "",
    batch: data.batch || m.batch || qm.batch || "",
    academicYear: data.academic_year || m.academic_year || qm.academic_year || data.academicYear || "",
    semesterLabel: data.semester_label || m.semester_label || qm.semester_label || data.semester || m.semester || qm.semester || "",
    section: data.section || m.section || qm.section || "",
    subject: data.subject || m.subject || qm.subject || "",
    exam: data.exam || m.exam || qm.exam || qm.qpaper_name || "",
    examName: data.exam_name || m.exam_name || qm.exam_name || "",
    markType: data.mark_type || m.mark_type || m.entry_mode || data.entry_mode || "",
    isUniversity: Boolean(data.is_university || m.is_university || data.isUniversity || m.isUniversity),
    qpaperMeta: m.qpaper_meta || qm || {},
    students: data.students || m.students || {}
  };
};

const extractStudentMarkTotal = (s) => {
  if (s == null) return { total: 0, absent: false };
  if (typeof s === "number") return { total: s, absent: false };
  if (typeof s === "string") {
    const trimmed = s.trim();
    if (trimmed.toUpperCase() === "A" || trimmed.toLowerCase() === "absent") return { total: 0, absent: true };
    const num = Number(trimmed);
    return { total: isNaN(num) ? 0 : num, absent: false };
  }
  const isAbsent = Boolean(
    s.absent === true ||
    s.absent === "true" ||
    s.isAbsent === true ||
    s.status === "absent" ||
    String(s.total || "").toUpperCase() === "A" ||
    String(s.total || "").toLowerCase() === "absent"
  );

  let total = 0;
  if (s.total !== undefined && s.total !== null && s.total !== "" && String(s.total).toUpperCase() !== "A") {
    total = Number(s.total) || 0;
  } else if (s.overall !== undefined && s.overall !== null && s.overall !== "") {
    total = Number(s.overall) || 0;
  } else if (s.mark !== undefined && s.mark !== null && s.mark !== "") {
    total = Number(s.mark) || 0;
  } else if (s.marks !== undefined && s.marks !== null && s.marks !== "") {
    total = Number(s.marks) || 0;
  } else if (s.score !== undefined && s.score !== null && s.score !== "") {
    total = Number(s.score) || 0;
  }

  if (total <= 0 && !isAbsent) {
    const coKeys = Object.keys(s).filter(k => /^CO\d+/i.test(k));
    if (coKeys.length > 0) {
      total = coKeys.reduce((acc, k) => acc + (Number(s[k]) || 0), 0);
    }
  }

  if (total <= 0 && !isAbsent) {
    ["partA", "partB", "partC"].forEach(partKey => {
      if (s[partKey] && typeof s[partKey] === "object") {
        Object.values(s[partKey]).forEach(item => {
          if (typeof item === "number") total += item;
          else if (item && typeof item === "object") {
            if (typeof item.mark === "number") total += item.mark;
            else if (typeof item.mark === "string" && !isNaN(Number(item.mark))) total += Number(item.mark);
          }
        });
      }
    });
  }

  if (total <= 0 && !isAbsent && s.assignment && typeof s.assignment === "object") {
    Object.values(s.assignment).forEach(mark => {
      const num = Number(mark);
      if (!isNaN(num)) total += num;
    });
  }

  return { total, absent: isAbsent };
};

const computeQpMaxMarks = (qp) => {
  if (!qp || typeof qp !== "object") return 0;
  if (Array.isArray(qp.rubrics) && qp.rubrics.length > 0) {
    const rSum = qp.rubrics.reduce((s, r) => s + (Number(r?.maxMarks) || 0), 0);
    if (rSum > 0) return rSum;
  }
  if (Number(qp.totalMarks || qp.total_marks || qp.maxMarks || 0) > 0) {
    return Number(qp.totalMarks || qp.total_marks || qp.maxMarks);
  }
  if (Array.isArray(qp.parts) && qp.parts.length > 0) {
    let sum = 0;
    qp.parts.forEach(part => {
      const m = Number(part?.marks_per_question || 0);
      if (m <= 0) return;
      const groups = new Set();
      (Array.isArray(part.questions) ? part.questions : []).forEach(q => {
        const base = String(q?.qno ?? "").replace(/\(?[ab]\)?$/i, "").trim();
        if (base) groups.add(base);
      });
      const count = groups.size || Number(part?.num_questions || 0);
      sum += count * m;
    });
    if (sum > 0) return sum;
  }
  if (Array.isArray(qp.assignment_config) && qp.assignment_config.length > 0) {
    let sum = 0;
    qp.assignment_config.forEach(q => {
      (Array.isArray(q?.mappings) ? q.mappings : []).forEach(m => {
        sum += Number(m?.marks || 0);
      });
    });
    if (sum > 0) return sum;
  }
  if (qp.co_weightage && typeof qp.co_weightage === "object") {
    const sum = Object.values(qp.co_weightage).reduce((a, b) => a + (Number(b) || 0), 0);
    if (sum > 0) return sum;
  }
  return 0;
};

export default function Marks() {
  const [studentData, setStudentData] = useState(() => getCachedStudentProfile());
  const [loading, setLoading] = useState(true);
  const [semesterConfigs, setSemesterConfigs] = useState([]);
  const [selectedSemKey, setSelectedSemKey] = useState(""); // "semNum|academicYear"
  const [marksList, setMarksList] = useState([]);
  const [syllabusSubjects, setSyllabusSubjects] = useState([]);
  const [excludedSubCodes, setExcludedSubCodes] = useState(() => new Set());
  const [courseNamesMap, setCourseNamesMap] = useState({});
  const [ciaConfigsMap, setCiaConfigsMap] = useState({});
  const [gradeList, setGradeList] = useState([]); // [{ grade, gradePoint, mark }]
  const [qpBySubExam, setQpBySubExam] = useState({}); // { subNorm: [{ examName, maxMarks, markType }] }
  const [expandedExam, setExpandedExam] = useState(null);
  const [viewMode, setViewMode] = useState("matrix"); // "matrix" | "cards"
  const [selectedCell, setSelectedCell] = useState(null); // { groupCode, exam }

  useEffect(() => {
    const cached = getCachedStudentProfile();
    if (cached) setStudentData(cached);

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) { setLoading(false); return; }
      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        if (snap.exists()) {
          const uData = snap.data();
          setStudentData(uData);
          setCachedStudentProfile(user.uid, uData);
        }
      } catch (err) { console.error(err); }
    });
    return () => unsub();
  }, []);

  // Resolve active semester_config for student's current date range
  const activeSemesterConfig = useMemo(() => {
    if (!semesterConfigs.length || !studentData) return null;
    const progKey = formatProgrammeKey(studentData.programme || "");
    const bStart = yearStartOf(studentData.batch || "");

    const mine = semesterConfigs.filter(c => {
      if (progKey && c.programme && formatProgrammeKey(c.programme) !== progKey) return false;
      const batches = Array.isArray(c.batch) ? c.batch : (c.batch ? [c.batch] : []);
      if (bStart && batches.length && !batches.some(b => String(b).includes(bStart))) return false;
      return true;
    });

    const pool = mine.length ? mine : semesterConfigs;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const inRange = pool.filter(c => {
      if (!c.startDate || !c.endDate) return false;
      return today >= new Date(`${c.startDate}T00:00:00`) && today <= new Date(`${c.endDate}T00:00:00`);
    });

    const distToRange = (c) => {
      if (!c.startDate || !c.endDate) return Infinity;
      const t = today.getTime();
      const s = new Date(`${c.startDate}T00:00:00`).getTime();
      const e = new Date(`${c.endDate}T00:00:00`).getTime();
      if (isNaN(s) || isNaN(e)) return Infinity;
      if (t < s) return s - t;
      if (t > e) return t - e;
      return 0;
    };

    return (inRange.length ? inRange : [...pool].sort((a, b) => distToRange(a) - distToRange(b)))[0] || null;
  }, [semesterConfigs, studentData]);

  // All available semesters for this student (defaulting to activeSemesterConfig)
  const availableSemesters = useMemo(() => {
    const map = new Map();
    const addSem = (semNum, ay, extra = {}) => {
      const n = deriveSemesterNumber(semNum);
      if (!n) return;
      const key = `${n}|${ay || ""}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          semNum: n,
          label: `${getOrdinal(Number(n))} Semester`,
          academicYear: ay || "",
          startDate: extra.startDate || "",
          endDate: extra.endDate || "",
          isCurrent: Boolean(extra.isCurrent)
        });
      } else if (extra.isCurrent) {
        const prev = map.get(key);
        map.set(key, { ...prev, ...extra, isCurrent: true });
      }
    };

    if (activeSemesterConfig) {
      const resolvedNum = resolveStudentSemNumber(activeSemesterConfig, studentData?.batch);
      addSem(resolvedNum, activeSemesterConfig.academicYear, {
        startDate: activeSemesterConfig.startDate,
        endDate: activeSemesterConfig.endDate,
        isCurrent: true
      });
    }

    const progKey = formatProgrammeKey(studentData?.programme || "");
    const bStart = yearStartOf(studentData?.batch || "");
    semesterConfigs.forEach(c => {
      if (progKey && c.programme && formatProgrammeKey(c.programme) !== progKey) return;
      const batches = Array.isArray(c.batch) ? c.batch : (c.batch ? [c.batch] : []);
      if (bStart && batches.length && !batches.some(b => String(b).includes(bStart))) return;
      const resolvedNum = resolveStudentSemNumber(c, studentData?.batch);
      addSem(resolvedNum, c.academicYear, { startDate: c.startDate, endDate: c.endDate });
    });

    marksList.forEach(m => {
      if (m.semNum) addSem(m.semNum, m.academicYear);
    });

    return Array.from(map.values()).sort((a, b) => Number(b.semNum) - Number(a.semNum));
  }, [activeSemesterConfig, semesterConfigs, marksList, studentData]);

  useEffect(() => {
    if (!selectedSemKey && availableSemesters.length > 0) {
      const current = availableSemesters.find(s => s.isCurrent) || availableSemesters[0];
      if (current) setSelectedSemKey(current.key);
    }
  }, [availableSemesters, selectedSemKey]);

  const activeSemObj = useMemo(() => {
    return availableSemesters.find(s => s.key === selectedSemKey)
      || availableSemesters.find(s => s.isCurrent)
      || availableSemesters[0]
      || null;
  }, [availableSemesters, selectedSemKey]);

  // Fetch initial student data, semester_config, cia_configs, syllabus, and scoped marks
  useEffect(() => {
    if (!studentData) return;
    const { regNo, programme, department, batch } = studentData;
    if (!regNo && !studentData.reg && !studentData.admNo && !studentData.admissionNo) {
      setTimeout(() => setLoading(false), 0);
      return;
    }

    let cancelled = false;

    const loadAll = async () => {
      try {
        const [semSnap, ciaSnap, namesMap, idxData] = await Promise.all([
          getDocs(collection(db, "semester_config")).catch(() => ({ docs: [] })),
          getDocs(collection(db, "cia_configs")).catch(() => ({ docs: [] })),
          fetchAllCourseNamesMap().catch(() => ({})),
          getCachedStudentIndex(db, regNo || studentData.reg || studentData.admNo || studentData.admissionNo).catch(() => null)
        ]);

        if (cancelled) return;

        const semCfgs = semSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        setSemesterConfigs(semCfgs);
        setCourseNamesMap(namesMap || {});

        const ciaMap = {};
        ciaSnap.docs.forEach(d => {
          const data = d.data() || {};
          ciaMap[d.id] = { id: d.id, ...data };
          if (data.examName) ciaMap[normPunct(data.examName)] = { id: d.id, ...data };
        });
        setCiaConfigsMap(ciaMap);

        const canonicalId = idxData?.canonicalId || idxData?.admissionNo || null;
        const candidateKeys = [
          regNo,
          studentData.reg,
          studentData.admNo,
          studentData.admissionNo,
          studentData.rollNo,
          studentData.uid,
          canonicalId
        ].filter(Boolean).map(k => String(k).trim());

        const targetProgNorm = normPunct(programme);
        const targetDeptNorm = normPunct(department);
        const targetBatchNorm = normPunct(batch);
        const progKey = formatProgrammeKey(programme);
        const deptKey = sanitizeKey(department);
        const batchKey = sanitizeKey(batch);

        // Fetch regulation + syllabus + marks + grade_configs in parallel
        const regulation = studentData.regulation || await getCachedRegulation(db, progKey, batch).catch(() => "");
        const deptWithSpace = String(department || "").trim().replace(/[.#$[\]/]/g, "_");
        const regClean = String(regulation || "").trim();
        const regSan = sanitizeKey(regClean);

        const resolveGradeConfigs = async () => {
          try {
            const tryKeys = [regSan, regClean].filter(Boolean);
            for (const k of tryKeys) {
              const gSnap = await getDoc(doc(db, "grade_configs", k)).catch(() => null);
              if (gSnap && gSnap.exists()) {
                const raw = gSnap.data() || {};
                const arr = Array.isArray(raw) ? raw : Object.values(raw);
                if (arr.length > 0) return arr;
              }
            }
            const allGradesSnap = await getDocs(collection(db, "grade_configs")).catch(() => ({ docs: [] }));
            let matched = [];
            allGradesSnap.docs.forEach(d => {
              if (matched.length > 0) return;
              if (!regClean || normPunct(d.id).includes(normPunct(regClean)) || normPunct(regClean).includes(normPunct(d.id))) {
                const raw = d.data() || {};
                matched = Array.isArray(raw) ? raw : Object.values(raw);
              }
            });
            if (matched.length === 0 && allGradesSnap.docs.length > 0) {
              const raw = allGradesSnap.docs[0].data() || {};
              matched = Array.isArray(raw) ? raw : Object.values(raw);
            }
            return matched;
          } catch {
            return [];
          }
        };

        const resolveSyllabus = async () => {
          const cached = await getCachedSyllabus(db, progKey, deptKey, regulation).catch(() => null);
          if (cached) return cached;
          const candidateKeys = [
            `${progKey}_${deptWithSpace}_${regClean}`,
            `${progKey}_${deptKey}_${regClean}`,
            `${progKey}_${deptWithSpace}_${regSan}`,
            `${deptKey}_${regClean}`,
            `${deptKey}_${regSan}`
          ].filter(Boolean);
          const snaps = await Promise.all(
            [...new Set(candidateKeys)].map(k => getDoc(doc(db, "syllabus_data", k)).catch(() => null))
          );
          const hit = snaps.find(s => s && s.exists())?.data();
          if (hit) return hit;

          // Fallback scan of syllabus_data matching department + regulation
          try {
            const allSnap = await getDocs(collection(db, "syllabus_data"));
            let best = null;
            allSnap.forEach(d => {
              const data = d.data() || {};
              if (!isDeptMatch(data.department || d.id, department)) return;
              const docReg = normPunct(data.regulation || d.id.split("_").pop() || "");
              const targetReg = normPunct(regClean);
              if (!targetReg || !docReg || docReg.includes(targetReg) || targetReg.includes(docReg)) {
                best = data;
              } else if (!best) {
                best = data;
              }
            });
            return best;
          } catch {
            return null;
          }
        };

        const [syllabusDoc, marksSnap, gradesArr] = await Promise.all([
          resolveSyllabus(),
          fetchScopedMarksDocs(db, { progKey, deptKey, batchKey }).catch(() => ({ docs: [] })),
          resolveGradeConfigs()
        ]);

        if (cancelled) return;
        setGradeList(Array.isArray(gradesArr) ? gradesArr.filter(g => g && g.grade) : []);

        if (syllabusDoc?.semesters && typeof syllabusDoc.semesters === "object") {
          const excluded = new Set();
          
          // Pass 1: Collect all inactive or Non-OBE subjects across all semesters
          Object.entries(syllabusDoc.semesters).forEach(([semKey, subs]) => {
            const sNum = deriveSemesterNumber(semKey);
            if (!Array.isArray(subs)) return;
            subs.forEach(sub => {
              const code = parseSubjectCodeKey(sub);
              if (!code) return;
              const subNorm = normPunct(code);
              const isNonObe = Boolean(
                sub && (sub.isNonOBE === true || sub.isNonOBE === "true" || sub.nonObe === true || sub.isNonObe === true)
              );
              const isInactive = Boolean(
                sub && (sub.isActive === false || sub.isActive === "false" || String(sub.status || "").toLowerCase() === "inactive")
              );
              if (isNonObe || isInactive) {
                excluded.add(`${sNum}|${subNorm}`);
                excluded.add(subNorm);
              }
            });
          });

          // Pass 2: Collect valid active OBE syllabus subjects (strictly deduplicated and excluded-filtered)
          const list = [];
          Object.entries(syllabusDoc.semesters).forEach(([semKey, subs]) => {
            const sNum = deriveSemesterNumber(semKey);
            if (!Array.isArray(subs)) return;
            const seenInSem = new Set();
            subs.forEach(sub => {
              const code = parseSubjectCodeKey(sub);
              if (!code) return;
              const subNorm = normPunct(code);
              const semCodeKey = `${sNum}|${subNorm}`;
              
              if (excluded.has(semCodeKey) || excluded.has(subNorm)) return;
              if (seenInSem.has(subNorm)) return;
              seenInSem.add(subNorm);

              const isNonObe = Boolean(
                sub && (sub.isNonOBE === true || sub.isNonOBE === "true" || sub.nonObe === true || sub.isNonObe === true)
              );
              const isInactive = Boolean(
                sub && (sub.isActive === false || sub.isActive === "false" || String(sub.status || "").toLowerCase() === "inactive")
              );
              if (isNonObe || isInactive) {
                excluded.add(semCodeKey);
                excluded.add(subNorm);
                return;
              }

              const name = sub.name || sub.subjectName || sub.courseName || sub.title || namesMap[`${deptKey}_${code}`] || namesMap[code] || "";
              list.push({ semNum: sNum, code, name, raw: sub });
            });
          });

          setSyllabusSubjects(list);
          setExcludedSubCodes(excluded);
        }

        const results = [];
        for (const docSnap of marksSnap.docs) {
          const id = docSnap.id;
          const data = docSnap.data() || {};
          const meta = extractMarksDocMeta(docSnap);
          const studentsMap = data.students || meta.students || {};

          const studentMarks = findStudentValInRecord(studentsMap, candidateKeys);
          if (studentMarks === undefined || studentMarks === null) continue;

          if (meta.programme && targetProgNorm && normPunct(meta.programme) !== targetProgNorm) continue;
          if (meta.department && department && !isDeptMatch(meta.department, department)) continue;
          if (meta.batch && batch && !isBatchMatch(meta.batch, batch)) continue;

          const { total, absent } = extractStudentMarkTotal(studentMarks);
          const rawExam = meta.examName || meta.exam || "";
          const resolvedExam = (isFirestoreKey(rawExam) && ciaMap[rawExam]?.examName)
            ? ciaMap[rawExam].examName
            : (meta.exam && ciaMap[meta.exam]?.examName && isFirestoreKey(meta.exam) ? ciaMap[meta.exam].examName : (rawExam || "Internal Exam"));

          const subCode = parseSubjectCodeKey(meta.subject) || parseSubjectCodeKey(id.split("_")[3] || "");
          results.push({
            docId: id,
            subjectCode: subCode || meta.subject || "Subject",
            exam: resolvedExam,
            markType: meta.markType || (meta.isUniversity ? "End Semester" : "Internal"),
            academicYear: meta.academicYear || "",
            semester: meta.semesterLabel || "",
            semNum: deriveSemesterNumber(meta.semesterLabel),
            isUniversity: !!meta.isUniversity,
            qpaperMeta: meta.qpaperMeta || {},
            marks: studentMarks,
            totalScored: total,
            isAbsent: absent
          });
        }

        setMarksList(results);
      } catch (err) {
        console.error("Fetch student marks error:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadAll();
    return () => { cancelled = true; };
  }, [studentData]);

  // Fetch conducted Question Papers (generated_qps) for subjects in the active semester
  useEffect(() => {
    if (!studentData || !activeSemObj) return;
    const { department, batch, section } = studentData;
    const deptKey = sanitizeKey(department);
    const ay = activeSemObj.academicYear;
    const semNum = activeSemObj.semNum;
    const bStart = yearStartOf(batch);
    if (!deptKey || !ay || !semNum) return;

    const targetCodes = new Set();
    syllabusSubjects.filter(s => s.semNum === semNum).forEach(s => targetCodes.add(s.code));
    marksList.filter(m => m.semNum === semNum && isAyMatch(m.academicYear, ay)).forEach(m => {
      if (m.subjectCode) targetCodes.add(m.subjectCode);
    });
    if (targetCodes.size === 0) return;

    let cancelled = false;
    (async () => {
      const map = {};
      const secKey = section ? sanitizeKey(section) : "";
      const docIds = [];
      targetCodes.forEach(code => {
        const cleanCode = sanitizeKey(code);
        if (secKey) docIds.push(`${deptKey}_${ay}_${cleanCode}_${secKey}`);
        docIds.push(`${deptKey}_${ay}_${cleanCode}`);
        if (cleanCode !== code) {
          if (secKey) docIds.push(`${deptKey}_${ay}_${code}_${secKey}`);
          docIds.push(`${deptKey}_${ay}_${code}`);
        }
      });

      const snaps = await Promise.all(
        [...new Set(docIds)].map(id => getDoc(doc(db, "generated_qps", id)).catch(() => null))
      );

      snaps.forEach(snap => {
        if (!snap || !snap.exists()) return;
        const d = snap.data() || {};
        const entries = (d.subject || d.parts || d.assignment_config) ? [d] : Object.values(d);
        entries.forEach(qp => {
          if (!qp || typeof qp !== "object") return;
          const qpSem = deriveSemesterNumber(qp.semester);
          if (qpSem && qpSem !== semNum) return;
          if (qp.batch && bStart && yearStartOf(qp.batch) && yearStartOf(qp.batch) !== bStart) return;
          const code = parseSubjectCodeKey(qp.subject_code || qp.subjectCode || qp.subject || qp.course);
          if (!code) return;
          const rawEx = qp.exam_name || qp.examName || qp.exam || qp.qpaper_name || "";
          const exName = (ciaConfigsMap[rawEx]?.examName) || (!isFirestoreKey(rawEx) ? rawEx : "");
          if (!exName) return;
          const subNorm = normPunct(code);
          if (!map[subNorm]) map[subNorm] = [];
          const maxMarks = computeQpMaxMarks(qp);
          const existing = map[subNorm].find(x => normPunct(x.examName) === normPunct(exName));
          if (!existing) {
            map[subNorm].push({ examName: exName, maxMarks, markType: qp.exam_type || "Internal" });
          } else if (maxMarks > existing.maxMarks) {
            existing.maxMarks = maxMarks;
          }
        });
      });

      if (!cancelled) setQpBySubExam(map);
    })();

    return () => { cancelled = true; };
  }, [studentData, activeSemObj, syllabusSubjects, marksList, ciaConfigsMap]);

  // Build subject groups for the active/selected semester
  const subjectGroups = useMemo(() => {
    if (!activeSemObj) return [];
    const targetSemNum = activeSemObj.semNum;
    const targetAy = activeSemObj.academicYear;
    const deptKey = sanitizeKey(studentData?.department || "");
    const groups = {};

    const ensureGroup = (code, fallbackName = "") => {
      const subNorm = normPunct(code);
      if (!subNorm) return null;
      if (excludedSubCodes.has(`${targetSemNum}|${subNorm}`) || excludedSubCodes.has(subNorm)) {
        return null;
      }
      if (!groups[subNorm]) {
        const resolvedName = fallbackName
          || courseNamesMap[`${deptKey}_${code}`]
          || courseNamesMap[code]
          || "";
        groups[subNorm] = {
          code,
          name: resolvedName,
          displayTitle: resolvedName ? `${code} - ${resolvedName}` : code,
          academicYear: targetAy,
          semester: activeSemObj.label,
          exams: []
        };
      }
      return groups[subNorm];
    };

    // 1. Add all subjects from syllabus_data for this semester (strictly excluding Non-OBE / inactive)
    syllabusSubjects
      .filter(s => s.semNum === targetSemNum && !excludedSubCodes.has(`${targetSemNum}|${normPunct(s.code)}`) && !excludedSubCodes.has(normPunct(s.code)))
      .forEach(s => ensureGroup(s.code, s.name));

    // 2. Add marks entries matching this semester + academic year (excluding Non-OBE / inactive)
    marksList
      .filter(m => {
        if (m.semNum && m.semNum !== targetSemNum) return false;
        if (targetAy && m.academicYear && !isAyMatch(m.academicYear, targetAy)) return false;
        if (excludedSubCodes.has(`${targetSemNum}|${normPunct(m.subjectCode)}`) || excludedSubCodes.has(normPunct(m.subjectCode))) return false;
        return true;
      })
      .forEach(m => {
        const grp = ensureGroup(m.subjectCode);
        if (!grp) return;
        const qpInfo = (qpBySubExam[normPunct(m.subjectCode)] || []).find(
          q => normPunct(q.examName) === normPunct(m.exam)
        );
        const coMaxSum = m.qpaperMeta?.co_weightage
          ? Object.values(m.qpaperMeta.co_weightage).reduce((a, b) => a + (Number(b) || 0), 0)
          : 0;
        const maxMarks = qpInfo?.maxMarks || coMaxSum || (m.isUniversity ? 100 : 0);

        grp.exams.push({
          ...m,
          maxMarks,
          status: "entered"
        });
      });

    // 3. Include conducted exams from generated_qps where mark entry is still pending
    Object.values(groups).forEach(grp => {
      if (excludedSubCodes.has(`${targetSemNum}|${normPunct(grp.code)}`) || excludedSubCodes.has(normPunct(grp.code))) return;
      const conducted = qpBySubExam[normPunct(grp.code)] || [];
      conducted.forEach(q => {
        const alreadyHas = grp.exams.some(ex => normPunct(ex.exam) === normPunct(q.examName));
        if (!alreadyHas) {
          grp.exams.push({
            docId: `pending_${grp.code}_${q.examName}`,
            subjectCode: grp.code,
            exam: q.examName,
            markType: q.markType || "Internal",
            maxMarks: q.maxMarks || 0,
            status: "pending",
            marks: {},
            totalScored: 0,
            isAbsent: false
          });
        }
      });

      grp.exams.sort((a, b) => (a.exam || "").localeCompare(b.exam || "", undefined, { numeric: true }));
    });

    return Object.values(groups).sort((a, b) => a.code.localeCompare(b.code));
  }, [activeSemObj, syllabusSubjects, excludedSubCodes, marksList, qpBySubExam, courseNamesMap, studentData]);

  const isEseExam = (exam) => {
    if (exam?.isUniversity) return true;
    const cfg = ciaConfigsMap[normPunct(exam?.exam)];
    if (cfg && (cfg.isUniversity || cfg.is_university)) return true;
    return /end\s*sem|ese|university/i.test(String(exam?.exam || ""));
  };

  const isFailingGrade = (gradeStr) => {
    const gNorm = String(gradeStr || "").trim().toUpperCase();
    if (!gNorm || gNorm === "—") return false;
    if (gradeList.length > 0) {
      const matched = gradeList.find(g => String(g.grade || "").trim().toUpperCase() === gNorm);
      if (matched) return Number(matched.gradePoint) === 0 || Number(matched.mark) === 0;
    }
    return ["U", "RA", "F", "AB", "WH", "SA"].includes(gNorm);
  };

  const resolveEseGrade = (exam) => {
    if (!exam || exam.status === "pending") return null;
    if (exam.isAbsent) return "AB";
    const m = exam.marks || {};
    if (m.grade && String(m.grade).trim() !== "") return String(m.grade).trim().toUpperCase();

    const gp = m.gradePoint ?? m.gpa;
    if (gp !== undefined && gp !== "" && gp !== null && gradeList.length > 0) {
      const byGp = gradeList.find(g => Number(g.gradePoint) === Number(gp));
      if (byGp?.grade) return String(byGp.grade).trim().toUpperCase();
    }

    const rawScore = m.overall ?? m.total ?? m.mark ?? exam.totalScored;
    if (rawScore !== undefined && rawScore !== "" && rawScore !== null && !isNaN(Number(rawScore)) && gradeList.length > 0) {
      const num = Number(rawScore);
      const sorted = [...gradeList].sort((a, b) => Number(b.mark || 0) - Number(a.mark || 0));
      const exact = sorted.find(g => Number(g.mark) === num);
      if (exact?.grade) return String(exact.grade).trim().toUpperCase();
      const matched = sorted.find(g => num >= Number(g.mark || 0));
      if (matched?.grade) return String(matched.grade).trim().toUpperCase();
      return String(sorted[sorted.length - 1]?.grade || "—").trim().toUpperCase();
    }
    return "—";
  };

  const getExamScore = (exam) => {
    if (exam.status === "pending") return null;
    if (exam.isAbsent) return "Absent";
    const { marks, totalScored } = exam;
    const extracted = extractStudentMarkTotal(marks);
    if (extracted.absent) return "Absent";
    if (extracted.total > 0) return extracted.total;
    if (totalScored > 0) return totalScored;
    if (marks.overall !== undefined && marks.overall !== "") return marks.overall;
    if (marks.total !== undefined && marks.total !== "") return marks.total;
    return 0;
  };

  const getDetailBreakdown = (exam) => {
    if (exam.status === "pending" || exam.isAbsent) return null;
    const { marks, markType } = exam;

    if (isEseExam(exam)) {
      const rows = [];
      const gradeStr = resolveEseGrade(exam);
      if (gradeStr && gradeStr !== "—") rows.push({ label: "Grade", value: gradeStr });
      if (marks.gradePoint !== undefined && marks.gradePoint !== "") rows.push({ label: "Grade Point", value: marks.gradePoint });
      if (rows.length > 0) return rows;
    }

    const coBreakdown = Object.keys(marks)
      .filter(k => /^CO\d+/i.test(k) && marks[k] !== undefined && marks[k] !== "" && marks[k] !== null)
      .sort((a, b) => Number(a.replace(/\D/g, "")) - Number(b.replace(/\D/g, "")))
      .map(co => ({ label: co.toUpperCase(), value: Number(marks[co]) || 0 }));
    if (coBreakdown.length > 0) return coBreakdown;

    if (marks.assignment && typeof marks.assignment === "object") {
      const assBreakdown = Object.entries(marks.assignment)
        .filter(([, m]) => m !== "" && m !== null && m !== undefined)
        .map(([qKey, mark]) => ({ label: qKey, value: mark }));
      if (assBreakdown.length > 0) return assBreakdown;
    }

    if (markType === "Overall" || (marks.overall !== undefined && marks.overall !== "")) {
      const rows = [];
      if (marks.overall !== undefined && marks.overall !== "") rows.push({ label: "Overall", value: marks.overall });
      if (marks.grade) rows.push({ label: "Grade", value: marks.grade });
      if (marks.gradePoint) rows.push({ label: "GP", value: marks.gradePoint });
      if (rows.length > 0) return rows;
    }

    const rows = [];
    if (marks.partA && Object.keys(marks.partA).length > 0) {
      rows.push({ label: "Part A", value: Object.values(marks.partA).reduce((s, m) => s + (Number(m) || 0), 0) });
    }
    if (marks.partB && Object.keys(marks.partB).length > 0) {
      rows.push({ label: "Part B", value: Object.values(marks.partB).reduce((s, m) => s + (Number(m.mark) || 0), 0) });
    }
    if (marks.partC && Object.keys(marks.partC).length > 0) {
      rows.push({ label: "Part C", value: Object.values(marks.partC).reduce((s, m) => s + (Number(m.mark) || 0), 0) });
    }
    return rows.length > 0 ? rows : null;
  };

  const summaryStats = useMemo(() => {
    let totalExams = 0;
    let enteredExams = 0;
    let pctSum = 0;
    let pctCount = 0;

    subjectGroups.forEach(g => {
      g.exams.forEach(ex => {
        totalExams += 1;
        if (ex.status === "entered") {
          enteredExams += 1;
          if (!ex.isAbsent && !isEseExam(ex) && ex.maxMarks > 0) {
            const sc = Number(getExamScore(ex));
            if (!isNaN(sc)) {
              pctSum += Math.min(100, Math.max(0, (sc / ex.maxMarks) * 100));
              pctCount += 1;
            }
          }
        }
      });
    });

    return {
      subjectCount: subjectGroups.length,
      totalExams,
      enteredExams,
      avgPct: pctCount > 0 ? Math.round(pctSum / pctCount) : null
    };
  }, [subjectGroups]);

  // Distinct ordered exam columns for the Matrix Table (sorted by cia_configs order & university last)
  const allExamColumns = useMemo(() => {
    const seen = new Map();
    subjectGroups.forEach(g => {
      g.exams.forEach(ex => {
        const key = normPunct(ex.exam);
        if (key && !seen.has(key)) seen.set(key, { key, label: ex.exam, isUni: isEseExam(ex) });
      });
    });
    return Array.from(seen.values()).sort((a, b) => {
      if (a.isUni !== b.isUni) return a.isUni ? 1 : -1;
      const ca = ciaConfigsMap[a.key];
      const cb = ciaConfigsMap[b.key];
      const oa = Number(ca?.order ?? ca?.displayOrder ?? Infinity);
      const ob = Number(cb?.order ?? cb?.displayOrder ?? Infinity);
      if (oa !== ob) return oa - ob;
      return a.label.localeCompare(b.label, undefined, { numeric: true });
    });
  }, [subjectGroups, ciaConfigsMap]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <Loader2 className="animate-spin text-[#120c7a]" size={42} />
        <p className="text-sm font-semibold text-slate-500 animate-pulse">Loading marks records...</p>
      </div>
    );
  }

  if (!studentData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <AlertCircle size={48} className="text-red-400" />
        <p className="text-lg font-bold text-slate-500">Unable to load student data</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Hero Header + KPI Strip */}
      <div className="bg-gradient-to-br from-[#120c7a] via-[#1b148f] to-[#2c22b5] rounded-3xl shadow-xl p-5 sm:p-7 text-white relative overflow-hidden">
        <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-white/5 pointer-events-none" />
        <div className="absolute -left-10 -bottom-14 w-40 h-40 rounded-full bg-white/5 pointer-events-none" />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-sm text-[11px] font-bold uppercase tracking-wider text-blue-100">
              <Calendar size={13} />
              <span>{activeSemObj?.isCurrent ? "Current Active Semester" : "Selected Semester"}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              {activeSemObj ? activeSemObj.label : "Academic Marks"}
              {activeSemObj?.academicYear && (
                <span className="text-blue-200 font-bold text-lg sm:text-xl ml-2">({activeSemObj.academicYear})</span>
              )}
            </h1>
            {activeSemObj?.startDate && activeSemObj?.endDate && (
              <p className="text-xs font-medium text-blue-200">
                Semester Period: {activeSemObj.startDate} to {activeSemObj.endDate}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            {/* Compact KPI Pills */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="bg-white/10 backdrop-blur-sm border border-white/15 rounded-2xl px-3.5 py-2.5 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-200 flex items-center justify-center gap-1">
                  <Layers size={11} /> Courses
                </div>
                <div className="text-lg font-black mt-0.5">{summaryStats.subjectCount}</div>
              </div>
              <div className="bg-white/10 backdrop-blur-sm border border-white/15 rounded-2xl px-3.5 py-2.5 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-200 flex items-center justify-center gap-1">
                  <CheckCircle2 size={11} /> Entered
                </div>
                <div className="text-lg font-black mt-0.5">
                  {summaryStats.enteredExams}
                  <span className="text-xs font-semibold text-blue-200">/{summaryStats.totalExams}</span>
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-sm border border-white/15 rounded-2xl px-3.5 py-2.5 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-200 flex items-center justify-center gap-1">
                  <Award size={11} /> Avg
                </div>
                <div className="text-lg font-black mt-0.5">
                  {summaryStats.avgPct !== null ? `${summaryStats.avgPct}%` : "—"}
                </div>
              </div>
            </div>

            {availableSemesters.length > 0 && (
              <select
                value={activeSemObj?.key || ""}
                onChange={(e) => {
                  setSelectedSemKey(e.target.value);
                  setExpandedExam(null);
                  setSelectedCell(null);
                }}
                className="bg-white text-slate-800 border-0 rounded-2xl px-4 py-2.5 text-sm font-bold shadow-md outline-none focus:ring-2 focus:ring-blue-300 cursor-pointer"
              >
                {availableSemesters.map(s => (
                  <option key={s.key} value={s.key}>
                    {s.label}{s.academicYear ? ` (${s.academicYear})` : ""}{s.isCurrent ? " — Current" : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* View Mode Switcher */}
      {subjectGroups.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-slate-500">
            {viewMode === "matrix"
              ? "Click any score cell to view CO / Part-wise breakdown."
              : "Click any assessment row to expand breakdown."}
          </p>
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setViewMode("matrix")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === "matrix" ? "bg-[#120c7a] text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"
                }`}
            >
              <Table2 size={14} /> Matrix
            </button>
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === "cards" ? "bg-[#120c7a] text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"
                }`}
            >
              <LayoutGrid size={14} /> Cards
            </button>
          </div>
        </div>
      )}

      {/* Subject Marks View */}
      {subjectGroups.length === 0 ? (
        <div className="bg-white rounded-3xl shadow-lg p-12 md:p-20 text-center border border-slate-100">
          <FileText size={48} className="mx-auto text-slate-200 mb-4" />
          <p className="text-lg font-bold text-slate-500">No subjects or marks found for this semester.</p>
          <p className="text-xs text-slate-400 mt-1">Try switching to another semester from the dropdown above.</p>
        </div>
      ) : viewMode === "matrix" ? (
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200/80 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="sticky left-0 z-10 bg-slate-50 px-5 py-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500 min-w-[240px] border-r border-slate-200/70">
                    Subject
                  </th>
                  {allExamColumns.length === 0 ? (
                    <th className="px-4 py-3.5 text-[11px] font-black uppercase tracking-wider text-slate-400 text-center">
                      Assessments
                    </th>
                  ) : (
                    allExamColumns.map(col => (
                      <th
                        key={col.key}
                        className="px-4 py-3.5 text-[11px] font-black uppercase tracking-wider text-[#120c7a] text-center whitespace-nowrap min-w-[110px]"
                      >
                        {col.label}
                      </th>
                    ))
                  )}
                  <th className="px-4 py-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500 text-center whitespace-nowrap border-l border-slate-200/70">
                    Entered
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subjectGroups.map((group) => {
                  const enteredCount = group.exams.filter(e => e.status === "entered").length;
                  const isRowSelected = selectedCell?.groupCode === group.code;
                  const selectedBreakdown = isRowSelected ? getDetailBreakdown(selectedCell.exam) : null;

                  return (
                    <React.Fragment key={group.code}>
                      <tr className="hover:bg-slate-50/70 transition-colors">
                        {/* Sticky Subject Cell */}
                        <td className="sticky left-0 z-10 bg-white px-5 py-3.5 border-r border-slate-100">
                          <div className="flex items-start gap-2.5">
                            <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#120c7a] text-white text-[11px] font-extrabold tracking-wide mt-0.5">
                              {group.code}
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-slate-800 leading-snug">
                              {group.name || group.code}
                            </span>
                          </div>
                        </td>

                        {/* Exam Matrix Cells */}
                        {allExamColumns.length === 0 ? (
                          <td className="px-4 py-3.5 text-center text-xs font-medium text-slate-400">
                            No exams yet
                          </td>
                        ) : (
                          allExamColumns.map(col => {
                            const ex = group.exams.find(e => normPunct(e.exam) === col.key);
                            if (!ex) {
                              return (
                                <td key={col.key} className="px-4 py-3.5 text-center text-slate-300 font-bold text-xs">
                                  —
                                </td>
                              );
                            }

                            if (ex.status === "pending") {
                              return (
                                <td key={col.key} className="px-3 py-3 text-center">
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold">
                                    <Clock size={11} /> Pending
                                  </span>
                                </td>
                              );
                            }

                            if (ex.isAbsent) {
                              return (
                                <td key={col.key} className="px-3 py-3 text-center">
                                  <span className="inline-block px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-[11px] font-extrabold">
                                    AB
                                  </span>
                                </td>
                              );
                            }

                            const isActiveCell = isRowSelected && normPunct(selectedCell.exam.exam) === col.key;

                            if (isEseExam(ex)) {
                              const gradeStr = resolveEseGrade(ex) || "—";
                              const failGrade = isFailingGrade(gradeStr);
                              const gradePillClass = failGrade
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : gradeStr === "—"
                                  ? "bg-slate-100 text-slate-500 border-slate-200"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200";
                              return (
                                <td key={col.key} className="px-3 py-3 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedCell(isActiveCell ? null : { groupCode: group.code, exam: ex })}
                                    className={`inline-flex items-center justify-center min-w-[44px] px-3 py-1 rounded-xl border transition-all cursor-pointer ${gradePillClass} ${isActiveCell ? "ring-2 ring-[#120c7a] scale-105" : "hover:brightness-95"
                                      }`}
                                  >
                                    <span className="text-sm font-black leading-tight">{gradeStr}</span>
                                  </button>
                                </td>
                              );
                            }

                            const score = getExamScore(ex);
                            const num = Number(score);
                            const pct = (!isNaN(num) && ex.maxMarks > 0)
                              ? Math.round((num / ex.maxMarks) * 100)
                              : null;
                            const pillClass = pct === null
                              ? "bg-indigo-50 text-[#120c7a] border-indigo-200"
                              : pct >= 50
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : pct >= 35
                                  ? "bg-amber-50 text-amber-700 border-amber-200"
                                  : "bg-rose-50 text-rose-700 border-rose-200";

                            return (
                              <td key={col.key} className="px-3 py-3 text-center">
                                <button
                                  type="button"
                                  onClick={() => setSelectedCell(isActiveCell ? null : { groupCode: group.code, exam: ex })}
                                  className={`inline-flex flex-col items-center px-3 py-1 rounded-xl border transition-all cursor-pointer ${pillClass} ${isActiveCell ? "ring-2 ring-[#120c7a] scale-105" : "hover:brightness-95"
                                    }`}
                                >
                                  <span className="text-sm font-black leading-tight">
                                    {score}
                                    {ex.maxMarks > 0 && (
                                      <span className="text-[11px] font-semibold opacity-70">/{ex.maxMarks}</span>
                                    )}
                                  </span>
                                </button>
                              </td>
                            );
                          })
                        )}

                        {/* Entered Count */}
                        <td className="px-4 py-3.5 text-center border-l border-slate-100">
                          <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${enteredCount > 0 ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                            }`}>
                            {enteredCount}/{group.exams.length}
                          </span>
                        </td>
                      </tr>

                      {/* Expanded Breakdown Row for clicked cell */}
                      {isRowSelected && (
                        <tr>
                          <td colSpan={allExamColumns.length + 2} className="px-6 py-3.5 bg-indigo-50/50 border-t border-indigo-100">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-black text-[#120c7a] uppercase tracking-wider mr-1">
                                  {group.code} • {selectedCell.exam.exam} Breakdown:
                                </span>
                                {selectedBreakdown && selectedBreakdown.length > 0 ? (
                                  selectedBreakdown.map((b, bi) => (
                                    <div key={bi} className="bg-white rounded-xl border border-indigo-200/80 px-3 py-1 flex items-center gap-2 shadow-2xs">
                                      <span className="text-[10px] font-bold text-slate-400 uppercase">{b.label}</span>
                                      <span className="text-xs font-black text-slate-800">{b.value}</span>
                                    </div>
                                  ))
                                ) : (
                                  <span className="text-xs font-medium text-slate-500">No sub-breakdown available.</span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setSelectedCell(null)}
                                className="text-xs font-bold text-slate-500 hover:text-slate-800"
                              >
                                Close
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {subjectGroups.map((group, gi) => {
            const enteredCount = group.exams.filter(e => e.status === "entered").length;
            return (
              <div
                key={group.code}
                className="bg-white rounded-2xl shadow-sm hover:shadow-md transition-shadow border border-slate-200/80 overflow-hidden flex flex-col"
              >
                {/* Card Header */}
                <div className="px-5 py-4 bg-slate-50/80 border-b border-slate-100 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[#120c7a] text-white text-xs font-extrabold tracking-wide">
                        <BookOpen size={12} />
                        {group.code}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-400">
                        {group.semester}
                      </span>
                    </div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-800 leading-snug truncate" title={group.name || group.code}>
                      {group.name || group.code}
                    </h2>
                  </div>

                  <span className={`shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full border ${enteredCount > 0
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-500 border-slate-200"
                    }`}>
                    {enteredCount}/{group.exams.length} Exams
                  </span>
                </div>

                {/* Exams List */}
                <div className="divide-y divide-slate-100 flex-1">
                  {group.exams.length === 0 ? (
                    <div className="px-5 py-10 text-center flex flex-col items-center justify-center gap-1.5 text-slate-400">
                      <Clock size={22} className="text-slate-300" />
                      <p className="text-xs font-semibold">No exams conducted or marks entered yet.</p>
                    </div>
                  ) : (
                    group.exams.map((exam, ei) => {
                      const score = getExamScore(exam);
                      const breakdown = getDetailBreakdown(exam);
                      const examKey = `${gi}-${ei}`;
                      const isExpanded = expandedExam === examKey;
                      const canExpand = exam.status === "entered" && (breakdown || exam.isAbsent);

                      const numericScore = (!exam.isAbsent && exam.status === "entered") ? Number(score) : NaN;
                      const pct = (!isNaN(numericScore) && exam.maxMarks > 0)
                        ? Math.min(100, Math.max(0, Math.round((numericScore / exam.maxMarks) * 100)))
                        : null;
                      const barColor = pct === null
                        ? "bg-indigo-500"
                        : pct >= 50
                          ? "bg-emerald-500"
                          : pct >= 35
                            ? "bg-amber-500"
                            : "bg-rose-500";

                      return (
                        <div key={examKey} className="transition-colors">
                          <div
                            onClick={() => canExpand && setExpandedExam(isExpanded ? null : examKey)}
                            className={`px-5 py-3.5 flex items-center justify-between gap-3 ${canExpand ? "cursor-pointer hover:bg-slate-50/90" : ""
                              } ${isExpanded ? "bg-indigo-50/40" : ""}`}
                          >
                            {/* Left: Exam Title + Type */}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-slate-800">{exam.exam || "—"}</span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border uppercase ${exam.markType === "Assignment" ? "bg-purple-50 text-purple-600 border-purple-200"
                                    : exam.markType === "CO Wise" || exam.markType === "CO wise" ? "bg-cyan-50 text-cyan-600 border-cyan-200"
                                      : exam.markType === "Overall" || exam.isUniversity ? "bg-amber-50 text-amber-600 border-amber-200"
                                        : "bg-blue-50 text-blue-600 border-blue-200"
                                  }`}>
                                  {exam.markType || "Internal"}
                                </span>
                              </div>
                              {breakdown && !exam.isAbsent && (
                                <p className="text-[11px] font-medium text-slate-400 truncate">
                                  {breakdown.map(b => `${b.label}: ${b.value}`).join(" • ")}
                                </p>
                              )}
                            </div>

                            {/* Right: Score + Mini Progress + Expand Icon */}
                            <div className="flex items-center gap-3 shrink-0">
                              {exam.status === "pending" ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500">
                                  <Clock size={11} /> Pending
                                </span>
                              ) : exam.isAbsent ? (
                                <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 border border-rose-200">
                                  ABSENT
                                </span>
                              ) : isEseExam(exam) ? (
                                (() => {
                                  const gradeStr = resolveEseGrade(exam) || "—";
                                  const failGrade = isFailingGrade(gradeStr);
                                  return (
                                    <span className={`inline-block text-sm font-black px-3 py-1 rounded-xl border ${failGrade ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      }`}>
                                      {gradeStr}
                                    </span>
                                  );
                                })()
                              ) : (
                                <div className="text-right min-w-[72px]">
                                  <div className="text-sm font-black text-[#120c7a]">
                                    {score}
                                    {exam.maxMarks > 0 && (
                                      <span className="text-xs font-semibold text-slate-400"> / {exam.maxMarks}</span>
                                    )}
                                  </div>
                                  {pct !== null && (
                                    <div className="mt-1 w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden ml-auto">
                                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                                    </div>
                                  )}
                                </div>
                              )}

                              {canExpand && (
                                <span className="text-slate-400">
                                  {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Expandable Breakdown Drawer */}
                          {isExpanded && breakdown && !exam.isAbsent && (
                            <div className="px-5 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-wrap gap-2">
                              {breakdown.map((b, bi) => (
                                <div
                                  key={bi}
                                  className="bg-white rounded-xl border border-slate-200/80 px-3 py-1.5 flex items-center gap-2 shadow-2xs"
                                >
                                  <span className="text-[10px] font-bold text-slate-400 uppercase">{b.label}</span>
                                  <span className="text-xs font-black text-slate-800">{b.value}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {isExpanded && exam.isAbsent && (
                            <div className="px-5 py-2.5 bg-rose-50/60 border-t border-rose-100 text-center">
                              <span className="text-xs font-bold text-rose-500">Student was marked absent for this assessment</span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
