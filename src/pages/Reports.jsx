import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { db, auth } from "../firebase";
import { doc, collection, onSnapshot, setDoc, getDoc, getDocs, query, where, updateDoc } from "firebase/firestore";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  ChevronDown,
  Plus,
  Minus,
  GripVertical,
  Upload,
  X,
  CheckCircle2,
  Eye,
  Download,
  FileText,
  Users,
  FileX,
  AlertCircle
} from "lucide-react";
import { useDepartments } from "../hooks/useDepartments";
import { useRegulations } from "../hooks/useRegulations";
import { useBatches } from "../hooks/useBatches";
import { formatProgDisplay, formatProgrammeKey, formatBatchDisplay, parseSubjectField } from "../lib/utils";
import { getQuestionPaperHTML, buildQuestionPaperPrintShell } from "../utils/questionPaperUtils";
import { typesetMath } from "../utils/mathJaxUtils";

import Layout from "../components/Layout";

const sanitizeKey = (key) => {
  if (!key) return '';
  return String(key).replace(/[.#$[\]]/g, '_');
};

const sanitizeKeyStrict = (key) => {
  if (!key) return '';
  return String(key).replace(/[.#$[\]/ ]/g, '_');
};

const deriveSemesterNumber = (semStr) => {
  if (!semStr) return null;
  const romanToNum = { "I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10 };
  if (romanToNum[semStr]) return romanToNum[semStr];
  const match = semStr.match(/\d+/);
  return match ? parseInt(match[0]) : null;
};

const getQpSubjectCode = (qp) => {
  if (!qp) return '';
  const raw = qp.subject;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && obj.code) return String(obj.code).trim();
    } catch {}
  }
  const parsed = parseSubjectField(raw);
  if (parsed.code) return parsed.code;
  return String(raw || '').trim();
};

const getQpSubjectName = (qp) => {
  if (!qp) return '';
  const raw = qp.subject;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && obj.name) return String(obj.name).trim();
    } catch {}
  }
  const parsed = parseSubjectField(raw);
  if (parsed.name) return parsed.name;
  return qp.subject_name || '';
};

const getQpSubjectDisplay = (qp) => {
  const code = getQpSubjectCode(qp);
  const name = getQpSubjectName(qp);
  if (code && name) return `${code} - ${name}`;
  return code || name || '';
};

const parseSubjectCodeKey = (val) => {
  if (!val) return '';
  if (typeof val === 'object') {
    val = val.code || val.CODE || val.subjectCode || val.courseCode || '';
  }
  let str = String(val).trim();
  if (!str || str.startsWith('{') || str.startsWith('[') || str.includes('OBJECT')) return '';
  if (str.includes(' - ')) {
    str = str.split(' - ')[0].trim();
  }
  str = str.split(' — ')[0].split(':')[0].trim().toUpperCase();
  const spaced = str.match(/^([A-Z]{2,}\s+\d+[A-Z0-9]*)/);
  return (spaced ? spaced[1] : str.split(/\s+/)[0]).trim();
};

const extractMarksDocMeta = (d) => {
  if (!d) return {};
  const data = typeof d.data === 'function' ? d.data() : (d || {});
  const m = data._meta || {};
  const qm = data.qpaper_meta || {};

  return {
    programme: data.programme || m.programme || qm.programme || '',
    department: data.department || m.department || qm.department || '',
    batch: data.batch || m.batch || qm.batch || '',
    academicYear: data.academic_year || m.academic_year || qm.academic_year || data.academicYear || '',
    semesterLabel: data.semester_label || qm.semester_label || m.semester_label || data.semester || m.semester || qm.semester || '',
    section: data.section || qm.section || m.section || '',
    subject: data.subject || qm.subject || m.subject || '',
    exam: data.exam || m.exam || qm.exam || qm.qpaper_name || '',
    examName: data.exam_name || m.exam_name || qm.exam_name || '',
    students: data.students || {}
  };
};

const yearStartOf = (s) => String(s || '').match(/(19|20)\d{2}/)?.[0] || '';

const matchesMarksSelection = (docMeta, { programme, department, batch, academicYear, semester, subject, section }) => {
  const norm = (s) => (s || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');

  if (programme && docMeta.programme && norm(docMeta.programme) !== norm(programme)) return false;
  if (department && docMeta.department && norm(docMeta.department) !== norm(department)) return false;
  // Batch / AY: compare admission start-year semantically so era formats
  // ("2025-2029" vs "25 Batch (2025-29)", "2026-27" vs "2026-2027") still match.
  if (batch && docMeta.batch) {
    const y1 = yearStartOf(docMeta.batch), y2 = yearStartOf(batch);
    if (y1 && y2) { if (y1 !== y2) return false; }
    else if (norm(docMeta.batch) !== norm(batch)) return false;
  }
  if (academicYear && docMeta.academicYear) {
    const y1 = yearStartOf(docMeta.academicYear), y2 = yearStartOf(academicYear);
    if (y1 && y2) { if (y1 !== y2) return false; }
    else if (norm(docMeta.academicYear) !== norm(academicYear)) return false;
  }
  // Semester: compare numbers ("3" vs "3rd Semester") instead of raw strings.
  if (semester && docMeta.semesterLabel) {
    const n1 = deriveSemesterNumber(docMeta.semesterLabel), n2 = deriveSemesterNumber(semester);
    if (n1 && n2) { if (Number(n1) !== Number(n2)) return false; }
    else if (norm(docMeta.semesterLabel) !== norm(semester)) return false;
  }
  if (section && docMeta.section && docMeta.section !== 'all' && norm(docMeta.section) !== norm(section)) return false;

  if (subject && docMeta.subject) {
    const selectedSubCode = parseSubjectCodeKey(subject);
    const docSubCode = parseSubjectCodeKey(docMeta.subject);
    if (selectedSubCode && docSubCode && selectedSubCode !== docSubCode) return false;
  }

  return true;
};

const extractStudentMarkTotal = (s) => {
  if (s == null) return { total: 0, absent: false };
  if (typeof s === 'number') return { total: s, absent: false };
  if (typeof s === 'string') {
    const trimmed = s.trim();
    if (trimmed.toUpperCase() === 'A' || trimmed.toLowerCase() === 'absent') return { total: 0, absent: true };
    const num = Number(trimmed);
    return { total: isNaN(num) ? 0 : num, absent: false };
  }
  const isAbsent = Boolean(
    s.absent === true ||
    s.absent === 'true' ||
    s.isAbsent === true ||
    s.status === 'absent' ||
    String(s.total || '').toUpperCase() === 'A' ||
    String(s.total || '').toLowerCase() === 'absent'
  );
  
  let total = 0;
  if (s.total !== undefined && s.total !== null && s.total !== '' && String(s.total).toUpperCase() !== 'A') {
    total = Number(s.total) || 0;
  } else if (s.overall !== undefined && s.overall !== null && s.overall !== '') {
    total = Number(s.overall) || 0;
  } else if (s.mark !== undefined && s.mark !== null && s.mark !== '') {
    total = Number(s.mark) || 0;
  } else if (s.marks !== undefined && s.marks !== null && s.marks !== '') {
    total = Number(s.marks) || 0;
  } else if (s.score !== undefined && s.score !== null && s.score !== '') {
    total = Number(s.score) || 0;
  }

  if (total <= 0 && !isAbsent) {
    const coKeys = Object.keys(s).filter(k => /^CO\d+/i.test(k));
    if (coKeys.length > 0) {
      total = coKeys.reduce((acc, k) => acc + (Number(s[k]) || 0), 0);
    }
  }

  if (total <= 0 && !isAbsent) {
    ['partA', 'partB', 'partC'].forEach(partKey => {
      if (s[partKey] && typeof s[partKey] === 'object') {
        Object.values(s[partKey]).forEach(item => {
          // Numeric strings from text inputs ("8") count the same as numbers.
          if (typeof item === 'number' && !isNaN(item)) total += item;
          else if (typeof item === 'string' && item.trim() !== '' && !isNaN(Number(item))) total += Number(item);
          else if (item && typeof item === 'object') {
            const mv = item.mark ?? item.marks ?? item.score ?? item.value;
            if (typeof mv === 'number' && !isNaN(mv)) total += mv;
            else if (typeof mv === 'string' && mv.trim() !== '' && !isNaN(Number(mv))) total += Number(mv);
          }
        });
      }
    });
  }

  if (total <= 0 && !isAbsent && s.assignment && typeof s.assignment === 'object') {
    Object.values(s.assignment).forEach(mark => {
      const num = Number(mark);
      if (!isNaN(num)) total += num;
    });
  }

  // Last resort for legacy save shapes (flat {Q1:..} maps, nested objects):
  // deep-sum every finite numeric leaf so entered marks are never invisible.
  if (total <= 0 && !isAbsent && s && typeof s === 'object') {
    const skipKeys = new Set(['name', 'reg', 'regno', 'admno', 'admissionno', 'grade', 'gradepoint', 'absent', 'isabsent', 'status', 'radio', 'percentage', 'percent', 'hours', 'topictaught', 'teachingaid', 'teachingmethodology', 'id', 'uid', 'qno', 'question', 'comment', 'remarks']);
    const stack = [s];
    const seen = new Set();
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
      seen.add(cur);
      if (Array.isArray(cur)) { cur.forEach(v => stack.push(v)); continue; }
      Object.entries(cur).forEach(([k, v]) => {
        const nk = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (skipKeys.has(nk)) return;
        if (typeof v === 'number' && isFinite(v)) { total += v; return; }
        if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) { total += Number(v); return; }
        if (v && typeof v === 'object') stack.push(v);
      });
    }
  }

  return { total, absent: isAbsent };
};

const normClean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const isRegMatch = (configReg, targetReg) => {
  if (!configReg || !targetReg) return true;
  const sc = sanitizeKey(configReg);
  const st = sanitizeKey(targetReg);
  if (sc === st) return true;
  const nc = normClean(configReg);
  const nt = normClean(targetReg);
  if (nc === nt) return true;
  const yc = nc.match(/\d{4}/)?.[0] || nc.match(/\d{2}/)?.[0];
  const yt = nt.match(/\d{4}/)?.[0] || nt.match(/\d{2}/)?.[0];
  if (yc && yt && yc === yt) return true;
  return nc.includes(nt) || nt.includes(nc);
};

const isAyMatch = (configAy, targetAy) => {
  if (!configAy || !targetAy) return true;
  const nc = normClean(configAy);
  const nt = normClean(targetAy);
  if (nc === nt) return true;
  return nc.includes(nt) || nt.includes(nc);
};

export default function Reports() {
  const navigate = useNavigate();
  const { departments: PROGRAMME_DEPARTMENTS, durations } = useDepartments();
  const { getRegulationForBatch } = useRegulations();
  const { getActiveBatches } = useBatches(durations);
  // Selection States
  const [programme, setProgramme] = useState("");
  const [department, setDepartment] = useState("");
  const [module, setModule] = useState("");
  const [batch, setBatch] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [semester, setSemester] = useState("");
  const [selectedSubject, setSelectedSubject] = useState("");
  const [extraSubject, setExtraSubject] = useState("");
  const [internalSubject, setInternalSubject] = useState("");
  const [selectedExam, setSelectedExam] = useState("");
  const [section, setSection] = useState("");
  const [selectedInternalExam, setSelectedInternalExam] = useState("");
  const [sectionConfigs, setSectionConfigs] = useState({});
  const userCleanupRef = useRef(null);
  const assignCleanupRef = useRef(null);
  const marksFallbackRef = useRef({});
  const marksCacheRef = useRef({});

  // Student List States
  const [students, setStudents] = useState([]);
  const [isEditing, setIsEditing] = useState(false);
  const showAdmNoCol = useMemo(() => students.some(s => s.admNo) && students.some(s => !s.regNo), [students]);
  const showRegNoCol = useMemo(() => students.some(s => s.regNo), [students]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [syllabusData, setSyllabusData] = useState(null);
  const [loadingSyllabus, setLoadingSyllabus] = useState(false);
  const [questionPapers, setQuestionPapers] = useState([]);
  const [loadingQPs, setLoadingQPs] = useState(false);
  const [selectedQP, setSelectedQP] = useState(null);
  const [showQPModal, setShowQPModal] = useState(false);
  const [modalCourseOutcomes, setModalCourseOutcomes] = useState([]);
  const [facultySignatureForQP, setFacultySignatureForQP] = useState('');
  const [showLogTemplateModal, setShowLogTemplateModal] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [modal, setModal] = useState({ show: false, type: 'alert', title: '', message: '', onConfirm: null });
  const [userRole, setUserRole] = useState(null);
  const [userAssignments, setUserAssignments] = useState([]);
  const [assignedProgs, setAssignedProgs] = useState([]);
  const [assignedDepts, setAssignedDepts] = useState([]);
  const [ciaConfigs, setCiaConfigs] = useState({});
  const [enteredInternalExamIds, setEnteredInternalExamIds] = useState([]);
  const [internalMarksRows, setInternalMarksRows] = useState([]);
  const [loadingInternalMarks, setLoadingInternalMarks] = useState(false);
  const [courseWeightageData, setCourseWeightageData] = useState({});
  const [internalSubjectCourseType, setInternalSubjectCourseType] = useState("");
  const [extraSubjectCourseType, setExtraSubjectCourseType] = useState("");
  const [configuredCoKeys, setConfiguredCoKeys] = useState([]);
  const [overallExamColumns, setOverallExamColumns] = useState([]);
  const [overallStudentData, setOverallStudentData] = useState({});
  const [loadingOverall, setLoadingOverall] = useState(false);
  const [overallInternalPct, setOverallInternalPct] = useState(0);
  const [overallCourseType, setOverallCourseType] = useState('');
  // Paper totals from generated_qps per exam (config ID + normalized exam-name keys).
  // Single source of truth so EXAM MAX and CO MAX always tally.
  const [paperTotals, setPaperTotals] = useState({});

  // Fetch actual CO keys from course_outcomes (set in COConfiguration.jsx)
  useEffect(() => {
    if (!((module === 'consolidation' || module === 'log-report') && programme && department && batch && academicYear && extraSubject)) {
      setConfiguredCoKeys([]);
      return;
    }
    const progKey = formatProgrammeKey(programme);
    const regulation = getRegulationForBatch(progKey, batch);
    if (!regulation) return;
    const coDocId = `${sanitizeKey(department)}_${sanitizeKey(regulation)}_${sanitizeKey(extraSubject)}_${sanitizeKey(academicYear)}`;
    const unsub = onSnapshot(doc(db, 'course_outcomes', coDocId), (snap) => {
      const data = snap.data();
      if (data) {
        const keys = Object.keys(data)
          .filter(k => /^CO\d+/i.test(k))
          .sort((a, b) => {
            const na = Number(a.replace(/[^0-9]/g, '')) || 0;
            const nb = Number(b.replace(/[^0-9]/g, '')) || 0;
            return na - nb;
          });
        setConfiguredCoKeys(keys);
      } else {
        setConfiguredCoKeys([]);
      }
    }, (err) => {
      console.error("Failed to fetch course_outcomes:", err);
      setConfiguredCoKeys([]);
    });
    return () => unsub();
  }, [module, programme, department, batch, academicYear, extraSubject, getRegulationForBatch]);

  // Fetch CIA Configs for exam name mapping
  useEffect(() => {
    const ciaRef = collection(db, 'cia_configs'); // Firestore collection reference
    const unsubscribe = onSnapshot(ciaRef, (snapshot) => { // Use onSnapshot for real-time updates
      if (!snapshot.empty) {
        const data = {};
        snapshot.forEach(doc => {
          const d = { id: doc.id, ...doc.data() };
          data[doc.id] = d;
          if (d.examName) {
            data[d.examName] = d;
            data[d.examName.toLowerCase()] = d;
          }
        });
        setCiaConfigs(data);
      }
    }, (error) => {
      console.error("CIA Configs Fetch Error:", error);
    });
    return () => unsubscribe();
  }, []);

  // Fetch course_type_weightage for overall calculation
  useEffect(() => {
    const wRef = collection(db, 'course_type_weightage');
    const unsub = onSnapshot(wRef, (snap) => {
      const data = {};
      snap.forEach(doc => { data[doc.id] = doc.data(); });
      setCourseWeightageData(data);
    });
    return () => unsub();
  }, []);

  // Track which exams have marks entered for current selection
  useEffect(() => {
    if (module !== 'internal' || !programme || !department || !batch || !academicYear || !semester) {
      setEnteredInternalExamIds([]);
      return;
    }
    const unsub = onSnapshot(collection(db, 'marks'), (snapshot) => {
      const ids = new Set();
      snapshot.forEach(doc => {
        const docMeta = extractMarksDocMeta(doc);
        if (matchesMarksSelection(docMeta, { programme, department, batch, academicYear, semester, subject: internalSubject, section })) {
          if (docMeta.exam) ids.add(docMeta.exam);
          if (docMeta.examName) ids.add(docMeta.examName);
        }
      });
      setEnteredInternalExamIds(Array.from(ids));
    }, (err) => console.error("Marks fetch error:", err));
    return () => unsub();
  }, [module, programme, department, batch, academicYear, semester, internalSubject, section]);

  const studentsRef = useRef(students);
  useEffect(() => { studentsRef.current = students; }, [students]);

  // Effective exam max: actual paper total wins over CIA config totalMarks.
  const examMaxFor = useCallback((key, fallback) => {
    if (key === undefined || key === null || key === '') return fallback;
    const hit = paperTotals[key] ?? paperTotals[String(key).trim().toLowerCase()];
    return hit ?? fallback;
  }, [paperTotals]);

  // Scan generated_qps for the internal subject's papers → paper totals by exam.
  // Keys cover every ID/name variant so config-ID, QP-ID and display-name lookups hit.
  useEffect(() => {
    if (module !== 'internal' || !internalSubject || !programme) {
      setPaperTotals({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let targetCode = parseSubjectCodeKey(internalSubject);
        if (!targetCode && typeof internalSubject === 'string' && internalSubject.trim().startsWith('{')) {
          try {
            const o = JSON.parse(internalSubject);
            targetCode = parseSubjectCodeKey(o.code || o.subjectCode || '');
          } catch { /* ignore */ }
        }
        if (!targetCode) { if (!cancelled) setPaperTotals({}); return; }
        const byear = yearStartOf(batch);
        const qpCodeOf = (qp) => {
          let raw = qp.subject || qp.course || qp.subject_code || qp.courseCode || '';
          if (typeof raw === 'string' && raw.trim().startsWith('{')) {
            try {
              const o = JSON.parse(raw);
              raw = o.code || o.subjectCode || '';
            } catch { return ''; }
          }
          return parseSubjectCodeKey(raw);
        };
        const snap = await getDocs(collection(db, 'generated_qps'));
        const map = {};
        const reg = (k, v) => {
          if (k === undefined || k === null || String(k).trim() === '' || !(v > 0)) return;
          map[k] = v;
          map[String(k).trim().toLowerCase()] = v;
        };
        snap.forEach(docSnap => {
          const dd = docSnap.data() || {};
          const list = [];
          if (dd.subject || dd.subject_code || dd.parts || dd.assignment_config || dd.qpaper_name) {
            list.push({ ...dd, _fieldId: docSnap.id });
          } else {
            Object.entries(dd).forEach(([fk, s]) => {
              if (s && typeof s === 'object' && (s.subject || s.batch)) list.push({ ...s, _fieldId: fk });
            });
          }
          list.forEach(qp => {
            if (qpCodeOf(qp) !== targetCode) return;
            if (qp.batch && byear && yearStartOf(qp.batch) && yearStartOf(qp.batch) !== byear) return;
            let total = 0;
            if (Array.isArray(qp.rubrics) && qp.rubrics.length > 0) {
              const rSum = qp.rubrics.reduce((a, r) => a + (Number(r?.maxMarks) || 0), 0);
              if (rSum > 0) total = rSum;
            }
            if (!(total > 0)) {
              (Array.isArray(qp.parts) ? qp.parts : []).forEach(p => {
                const n = Number(p.num_questions || 0), m = Number(p.marks_per_question || 0);
                if (n > 0 && m > 0) total += n * m;
              });
            }
            if (!(total > 0) && Array.isArray(qp.assignment_config)) {
              total = qp.assignment_config.reduce((a, q) => a + (Number(q.marks) || 0), 0);
            }
            if (!(total > 0)) return;
            [qp._fieldId, qp.id, qp.qpaper_name, qp.qpaperName, qp.exam_name, qp.examName, qp.exam].forEach(k => reg(k, total));
          });
        });
        if (!cancelled) setPaperTotals(map);
      } catch (e) {
        console.warn('paper totals scan failed:', e);
        if (!cancelled) setPaperTotals({});
      }
    })();
    return () => { cancelled = true; };
  }, [module, internalSubject, programme, department, batch]);

  // Fetch course type for a subject by trying every known doc key format,
  // then falling back to a field query on the `code` field.
  const fetchCourseType = useCallback(async (subject) => {
    if (!subject || !programme || !department) return '';

    // 0. Check syllabusData if available
    if (syllabusData?.semesters && semester) {
      const semNum = deriveSemesterNumber(semester);
      const semSubjects = syllabusData.semesters[semNum] || [];
      const foundSub = semSubjects.find(s => s && (s.code === subject || s.name === subject || subject.startsWith(s.code)));
      if (foundSub?.type) return foundSub.type;
      if (foundSub?.courseType) return foundSub.courseType;
    }

    const progKey = formatProgrammeKey(programme);
    const deptKey = sanitizeKey(department);
    const deptKeyStrict = sanitizeKeyStrict(department);
    const regulation = batch ? getRegulationForBatch(progKey, batch) : '';
    const regKey = regulation ? sanitizeKey(regulation) : '';
    const subjectKey = sanitizeKey(subject);

    const tryGet = async (key) => {
      const snap = await getDoc(doc(db, 'courses', key));
      return snap.exists() ? (snap.data().type || '') : '';
    };

    const keyVariants = [];
    if (regKey) keyVariants.push(`${progKey}_${deptKey}_${regKey}_${subjectKey}`);
    if (regKey && deptKeyStrict !== deptKey) keyVariants.push(`${progKey}_${deptKeyStrict}_${regKey}_${subjectKey}`);
    keyVariants.push(`${progKey}_${deptKey}_${subject}`);
    if (deptKeyStrict !== deptKey) keyVariants.push(`${progKey}_${deptKeyStrict}_${subject}`);
    keyVariants.push(`${progKey}_Overall_${subject}`);
    if (regKey) keyVariants.push(`${progKey}_Overall_${regKey}_${subject}`);
    keyVariants.push(`${progKey}_${deptKey}_${subjectKey}`);
    if (regKey) keyVariants.push(`${progKey}_${deptKey}_${regKey}_${subject}`);

    const uniqueVariants = [...new Set(keyVariants)];
    for (const key of uniqueVariants) {
      const type = await tryGet(key);
      if (type) return type;
    }

    // Fallback: field query on `code` — covers any doc key format not guessed above
    const normProg = (v) => String(v ?? '').replace(/[.#$[\]/ ]/g, '_');
    try {
      const qSnap = await getDocs(query(collection(db, 'courses'), where('code', '==', subject)));
      let best = '';
      let bestScore = -1;
      qSnap.forEach(d => {
        const data = d.data();
        if (normProg(data.programme || '') !== progKey) return;
        const deptNorm = normProg(data.department || '');
        let score = 0;
        if (deptNorm === deptKey) score = 3;
        else if (deptNorm === 'Overall') score = 2;
        else if (regKey && normProg(data.regulation || '') === regKey) score = 1;
        if (score > bestScore) {
          bestScore = score;
          best = data.type || '';
        }
      });
      if (best) return best;
    } catch (e) {
      console.error("Course type query failed:", e);
    }

    // Default heuristic from subject name/code
    const sStr = String(subject || '').toLowerCase();
    if (sStr.includes('lab') || sStr.includes('practical') || sStr.includes('laboratory')) {
      return 'Practical';
    }
    return 'Theory';
  }, [programme, department, batch, semester, syllabusData, getRegulationForBatch]);

  // Fetch course type for selected internal subject
  useEffect(() => {
    if (!internalSubject || !programme || !department) {
      setInternalSubjectCourseType("");
      return;
    }
    let cancelled = false;
    (async () => {
      const type = await fetchCourseType(internalSubject);
      if (!cancelled) setInternalSubjectCourseType(type);
    })();
    return () => { cancelled = true; };
  }, [internalSubject, programme, department, batch, getRegulationForBatch, fetchCourseType]);

  // Fetch course type for consolidation subject
  useEffect(() => {
    if (!extraSubject || !programme || !department) {
      setExtraSubjectCourseType("");
      return;
    }
    let cancelled = false;
    (async () => {
      const type = await fetchCourseType(extraSubject);
      if (!cancelled) setExtraSubjectCourseType(type);
    })();
    return () => { cancelled = true; };
  }, [extraSubject, programme, department, batch, getRegulationForBatch, fetchCourseType]);

  useEffect(() => {
    if (module !== 'internal' || !selectedInternalExam || !programme || !department || !batch || !academicYear || !semester || !internalSubject || selectedInternalExam === '__overall__') {
      setInternalMarksRows([]);
      return;
    }
    let cancelled = false;
    const fetchMarks = async () => {
      setLoadingInternalMarks(true);
      try {
        const selectedConfig = ciaConfigs[selectedInternalExam] || Object.values(ciaConfigs || {}).find(c => c.id === selectedInternalExam || c.examName === selectedInternalExam);
        const targetExamName = selectedConfig?.examName || selectedInternalExam;
        // Paper total wins so MARK % is computed against the actual paper, tallying CO MAX.
        const totalMarks = examMaxFor(selectedInternalExam, examMaxFor(targetExamName, selectedConfig?.totalMarks || 100));

        const snap = await getDocs(collection(db, 'marks'));
        const rowsMap = {};
        const studentMap = {};
        studentsRef.current.forEach(st => {
          studentMap[st.reg] = st;
          if (st.regNo) studentMap[st.regNo] = st;
          if (st.admNo) studentMap[st.admNo] = st;
        });

        const normExam = (s) => (s || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');
        const selNorm = normExam(selectedInternalExam);
        const targetNorm = normExam(targetExamName);

        snap.forEach(doc => {
          const docMeta = extractMarksDocMeta(doc);
          if (!matchesMarksSelection(docMeta, { programme, department, batch, academicYear, semester, subject: internalSubject, section })) return;

          const docExamNorm = normExam(docMeta.exam);
          const docExamNameNorm = normExam(docMeta.examName);

          const isExamMatch = (
            docMeta.exam === selectedInternalExam ||
            (docExamNorm && (docExamNorm === selNorm || docExamNorm === targetNorm)) ||
            docMeta.examName === selectedInternalExam ||
            (docExamNameNorm && (docExamNameNorm === selNorm || docExamNameNorm === targetNorm)) ||
            (selectedInternalExam && doc.id.includes(selectedInternalExam)) ||
            (selNorm && normExam(doc.id).includes(selNorm)) ||
            (targetNorm && normExam(doc.id).includes(targetNorm))
          );
          if (!isExamMatch) return;

          const data = doc.data() || {};
          Object.entries(data.students || {}).forEach(([reg, s]) => {
            const { total, absent } = extractStudentMarkTotal(s);
            if (total <= 0 && !absent) return;

            const stInfo = studentMap[reg] || {};
            const name = stInfo.name || reg;
            const displayReg = stInfo.regNo || stInfo.admNo || reg;

            if (!rowsMap[reg] || rowsMap[reg].total < total) {
              rowsMap[reg] = { reg: displayReg, rawReg: reg, name, total, absent };
            }
          });
        });

        const rows = Object.values(rowsMap).map(r => ({
          ...r,
          mark: r.absent ? "Absent" : Math.min(100, Math.round((r.total / totalMarks) * 100))
        })).sort((a, b) => String(a.reg).localeCompare(String(b.reg), undefined, { numeric: true, sensitivity: 'base' }));

        if (!cancelled) setInternalMarksRows(rows);
      } catch (err) {
        console.error("Fetch internal marks error:", err);
        if (!cancelled) setInternalMarksRows([]);
      } finally {
        if (!cancelled) setLoadingInternalMarks(false);
      }
    };
    fetchMarks();
    return () => { cancelled = true; };
  }, [module, selectedInternalExam, programme, department, batch, academicYear, semester, ciaConfigs, internalSubject, section, examMaxFor]);

  const getExamCategory = (config) => {
    if (!config) return "Written Test";
    if (config.isAssignment || config.isActivity || /assignment|activity/i.test(config.examName || '')) return "Activity";
    if (config.isProject || /project/i.test(config.examName || '')) return "Project";
    if (config.isPractical || /practical|lab/i.test(config.examName || '')) return "Practical";
    if (config.isUniversity || /end\s*sem|ese|university/i.test(config.examName || '')) return "ESE";
    if (config.isIndirectAssessment || /survey|indirect/i.test(config.examName || '')) return "Indirect Assessment";
    return "Written Test";
  };

  const computeCategorySubtotal = (col, studentExams) => {
    if (!col || !col.exams || col.exams.length === 0) return 0;
    if (col.hasExamWeights) {
      let sum = 0;
      col.exams.forEach(ex => {
        const e = studentExams?.[ex.id];
        if (e && !e.absent) {
          sum += ((e.pct || 0) * (ex.examWeightage / 100));
        }
      });
      return Math.round(sum * 100) / 100;
    }

    const pcts = col.exams.map(ex => {
      const e = studentExams?.[ex.id];
      if (!e || e.absent) return 0;
      return e.pct || 0;
    });

    if (col.bestCount && col.bestCount > 0) {
      const sorted = [...pcts].sort((a, b) => b - a);
      const topN = sorted.slice(0, col.bestCount);
      const avg = topN.length > 0 ? (topN.reduce((a, b) => a + b, 0) / topN.length) : 0;
      return Math.round(avg * 100) / 100;
    }

    const count = col.exams.length || 1;
    const avg = pcts.reduce((a, b) => a + b, 0) / count;
    return Math.round(avg * 100) / 100;
  };

  // Fetch overall data across all exams for the subject's course type
  useEffect(() => {
    if (module !== 'internal' || selectedInternalExam !== '__overall__' || !programme || !department || !batch || !academicYear || !semester || !internalSubject) {
      setOverallExamColumns([]);
      setOverallStudentData({});
      setOverallInternalPct(0);
      setOverallCourseType('');
      return;
    }
    const progKey = formatProgrammeKey(programme);
    const regulation = getRegulationForBatch(progKey, batch);
    if (!regulation) return;
    const regKey = sanitizeKey(regulation);
    const regKeyStrict = sanitizeKeyStrict(regulation);
    const courseType = internalSubjectCourseType || '';

    let cancelled = false;
    const fetchOverall = async () => {
      setLoadingOverall(true);
      try {
        const allCiaMap = Object.fromEntries(Object.entries(ciaConfigs || {}).map(([id, c]) => [id, { id, ...c }]));
        const seenDocIds = new Set();
        const primaryConfigs = Object.values(ciaConfigs || {}).filter(c => {
          if (!c || !c.id || seenDocIds.has(c.id)) return false;
          seenDocIds.add(c.id);
          return true;
        });

        const ayKeyStrict = sanitizeKeyStrict(academicYear);
        const ayKey = sanitizeKey(academicYear);
        const regAyKeyStrict = `${regKeyStrict}_${ayKeyStrict}`;
        const regAyKey = `${regKey}_${ayKey}`;

        let weightageDoc = courseWeightageData[regAyKeyStrict] || courseWeightageData[regAyKey] || courseWeightageData[regKeyStrict] || courseWeightageData[regKey];
        if (!weightageDoc && courseWeightageData) {
          for (const [docId, val] of Object.entries(courseWeightageData)) {
            if (!val || typeof val !== 'object') continue;
            if (isRegMatch(docId, regulation)) {
              if (academicYear && isAyMatch(docId, academicYear)) {
                weightageDoc = val;
                break;
              }
              if (!weightageDoc) weightageDoc = val;
            }
          }
        }
        weightageDoc = weightageDoc || {};

        const ctAliases = (() => {
          const base = String(courseType || '').trim();
          const low = base.toLowerCase();
          if (low.includes('lab') || low.includes('practical')) return [base, 'Practical', 'Laboratory', 'Lab', 'Practical Courses', 'Laboratory Courses'];
          if (low.includes('integrated') || low.includes('theory cum practical')) return [base, 'Theory cum Practical', 'Integrated', 'Theory'];
          return [base];
        })();
        const isLabOrPracticalSubject = /lab|practical/i.test(String(courseType || ''));
        const findCtKey = (docObj) => Object.keys(docObj || {}).find(
          k => !k.startsWith('_') && ctAliases.some(a => a && (k.toLowerCase() === a.toLowerCase() || (isLabOrPracticalSubject && /practical|lab/i.test(k))))
        );
        let matchedCtKey = findCtKey(weightageDoc);
        if (!matchedCtKey && courseWeightageData) {
          for (const [docId, val] of Object.entries(courseWeightageData)) {
            if (!val || typeof val !== 'object' || !isRegMatch(docId, regulation)) continue;
            const k = findCtKey(val);
            if (k) { weightageDoc = val; matchedCtKey = k; break; }
          }
        }
        const ctWeightage = weightageDoc[courseType] || (matchedCtKey ? weightageDoc[matchedCtKey] : null) || (!isLabOrPracticalSubject ? weightageDoc[Object.keys(weightageDoc).find(k => !k.startsWith('_'))] : null) || {};
        const catConfigMap = ctWeightage._category_config || (isLabOrPracticalSubject ? { Practical: { consider_for_internal: true, weightage: 100 } } : {});
        const normalizedCatConfigMap = {};
        Object.entries(catConfigMap).forEach(([k, v]) => { normalizedCatConfigMap[k.toUpperCase()] = v; });
        const pctMap = weightageDoc._percentages || {};
        const matchedPctKey = Object.keys(pctMap).find(k => ctAliases.some(a => a && (k.toLowerCase() === a.toLowerCase() || (isLabOrPracticalSubject && /practical|lab/i.test(k)))));
        const internalPct = Number(pctMap[courseType] ?? (matchedPctKey ? pctMap[matchedPctKey] : 0)) || 0;

        const columns = [];
        let allExamIds = [];

        const catOrder = ['Written Test', 'Activity', 'Practical', 'Project'];
        const catEntries = Object.keys(normalizedCatConfigMap).length > 0
          ? catOrder.filter(c => c.toUpperCase() in normalizedCatConfigMap).map(c => [c, normalizedCatConfigMap[c.toUpperCase()]])
          : Object.entries(catConfigMap);

        catEntries.forEach(([catName, catCfg]) => {
          if (catCfg.consider_for_internal === false) return;
          const catWeight = Number(catCfg.weightage) || 0;
          const bestCount = Number(catCfg.best_count) || null;
          const examWeights = catCfg.exam_weightage || {};
          const examMarks = catCfg.exam_marks || {};

          // Find candidate exams for this category from explicit configs + dynamic discovery
          const explicitIds = new Set([
            ...Object.keys(examWeights),
            ...Object.keys(examMarks)
          ]);

          const dynamicExams = primaryConfigs.filter(c => {
            if (regulation && c.regulation && sanitizeKey(c.regulation) !== regKey && sanitizeKeyStrict(c.regulation) !== regKeyStrict) return false;
            if (courseType && Array.isArray(c.courseTypes) && c.courseTypes.length > 0) {
              const ctMatch = c.courseTypes.some(t => {
                const tl = String(t).trim().toLowerCase();
                return ctAliases.some(a => a && tl === a.toLowerCase());
              });
              if (!ctMatch) return false;
            }
            const cAY = String(c.academicYear || '').trim();
            const selAY = String(academicYear || '').trim();
            if (cAY && selAY && sanitizeKey(cAY) !== sanitizeKey(selAY)) return false;
            const cat = getExamCategory(c);
            const isExamPractical = c.isPractical || /practical|lab|observation|record/i.test(c.examName || c.id || '');
            if (isLabOrPracticalSubject && !isExamPractical && !c.isUniversity && !c.isIndirectAssessment) return false;
            if (!isLabOrPracticalSubject && normCourseType === 'theory' && isExamPractical) return false;
            return cat.toLowerCase() === catName.toLowerCase();
          });

          const candidates = [];
          explicitIds.forEach(eid => {
            const c = allCiaMap[eid] || primaryConfigs.find(pc => pc.id === eid || pc.examName === eid);
            if (c) candidates.push(c);
          });
          dynamicExams.forEach(c => candidates.push(c));

          // Deduplicate by normalized name
          const uniqueExamMap = new Map();
          candidates.forEach(c => {
            const normKey = String(c.examName || c.id || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
            if (!normKey) return;
            if (!uniqueExamMap.has(normKey)) {
              uniqueExamMap.set(normKey, c);
            }
          });
          const uniqueExams = Array.from(uniqueExamMap.values());
          if (uniqueExams.length === 0) return;

          uniqueExams.sort((a, b) => {
            const nameA = String(a.examName || a.id || '');
            const nameB = String(b.examName || b.id || '');
            return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
          });

          const colExams = uniqueExams.map(ciaConf => {
            const eid = ciaConf.id;
            const examName = ciaConf.examName || eid;
            const ew = Number(examWeights[eid] ?? examWeights[examName]) || 0;
            const configuredMax = examMarks[eid] ?? examMarks[examName];
            const maxMark = configuredMax != null && configuredMax !== ''
              ? Number(configuredMax)
              : examMaxFor(eid, examMaxFor(examName, ciaConf.totalMarks || 100));
            allExamIds.push(eid);
            return {
              id: eid,
              examName,
              totalMarks: maxMark,
              category: catName,
              catWeight,
              examWeightage: ew,
              hasExamWeights: ew > 0
            };
          });

          const hasExamWeights = colExams.some(e => e.hasExamWeights && e.examWeightage > 0);
          columns.push({
            category: catName,
            catWeight,
            bestCount,
            hasExamWeights,
            exams: colExams
          });
        });

        // Fetch all marks docs for this subject and group by _meta fields
        const marksSnap = await getDocs(collection(db, 'marks'));

        // Group marks by ALL _meta identifiers for maximum matching
        const marksByExam = {};
        marksSnap.forEach(d => {
          const docMeta = extractMarksDocMeta(d);
          if (!matchesMarksSelection(docMeta, { programme, department, batch, academicYear, semester, subject: internalSubject, section })) return;

          const md = d.data() || {};
          const students = {};
          Object.entries(md.students || {}).forEach(([reg, s]) => {
            const { total, absent } = extractStudentMarkTotal(s);
            if (total <= 0 && !absent) return;
            students[reg] = { scored: total, absent };
          });
          if (Object.keys(students).length === 0) return;

          // Index by every possible identifier from the marks doc
          const addUnder = (key) => {
            if (!key) return;
            if (!marksByExam[key]) marksByExam[key] = {};
            Object.assign(marksByExam[key], students);
          };
          addUnder(docMeta.exam);
          addUnder(docMeta.examName);
          addUnder(sanitizeKey(docMeta.exam));
          addUnder(sanitizeKey(docMeta.examName));
          // Also index by doc ID
          addUnder(d.id);
          const parts = d.id.split('_');
          if (parts.length >= 8) {
            const examFromDoc = parts[4];
            addUnder(examFromDoc);
          }
        });

        // Match marks to columns using aggressive matching
        const marksMap = {};
        columns.forEach(col => {
          col.exams.forEach(exCol => {
            const ciaConf = allCiaMap[exCol.id];
            const examName = ciaConf?.examName || exCol.examName || '';
            const matched = 
              marksByExam[exCol.id] ||
              marksByExam[sanitizeKey(exCol.id)] ||
              marksByExam[examName] ||
              marksByExam[sanitizeKey(examName)] ||
              marksByExam[String(examName).toLowerCase()] ||
              {};
            marksMap[exCol.id] = matched;
          });
        });

        // Build student data
        const studentData = {};
        const stRef = studentsRef.current;
        stRef.forEach(st => {
          studentData[st.reg] = { name: st.name, exams: {} };
        });

        columns.forEach(col => {
          col.exams.forEach(exCol => {
            const examMarks = marksMap[exCol.id] || {};
            Object.entries(examMarks).forEach(([reg, { scored, absent }]) => {
              if (!studentData[reg]) {
                const found = stRef.find(s => s.reg === reg);
                studentData[reg] = { name: found?.name || reg, exams: {} };
              }
              const pct = exCol.totalMarks > 0 ? (scored / exCol.totalMarks) * 100 : 0;
              let weightedPct = 0;
              if (col.hasExamWeights && exCol.examWeightage > 0) {
                weightedPct = pct * (exCol.examWeightage / 100);
              } else if (!col.bestCount || col.bestCount <= 0) {
                const catCount = col.exams.length || 1;
                weightedPct = pct / catCount;
              }
              studentData[reg].exams[exCol.id] = { scored, maxMarks: exCol.totalMarks, pct: Math.round(pct * 100) / 100, weightedPct: Math.round(weightedPct * 100) / 100, absent };
            });
          });
        });

        if (!cancelled) {
          setOverallExamColumns(columns);
          setOverallStudentData(studentData);
          setOverallInternalPct(internalPct);
          setOverallCourseType(courseType);
        }
      } catch (err) {
        console.error("Overall fetch error:", err);
        if (!cancelled) { setOverallExamColumns([]); setOverallStudentData({}); setOverallInternalPct(0); setOverallCourseType(''); }
      } finally {
        if (!cancelled) setLoadingOverall(false);
      }
    };
    fetchOverall();
    return () => { cancelled = true; };
  }, [module, selectedInternalExam, programme, department, batch, academicYear, semester, internalSubject, internalSubjectCourseType, section, ciaConfigs, courseWeightageData, getRegulationForBatch, examMaxFor]);

  useEffect(() => {
    const user = auth.currentUser;
    if (user) {
      const userRef = doc(db, 'users', user.uid);
      const unsub1 = onSnapshot(userRef, (snapshot) => {
        if (assignCleanupRef.current) assignCleanupRef.current();
        if (snapshot.exists()) {
          const userData = snapshot.data();
          setUserRole(userData.role);

          const assignmentsRef = collection(db, 'subject_assignments');
          const unsub2 = onSnapshot(assignmentsRef, (assignSnap) => {
            if (!assignSnap.empty) {
              const data = {}; assignSnap.forEach(d => { data[d.id] = d.data(); });
              const progs = new Set();
              const depts = new Set();

              Object.entries(data).forEach(([progKey, deptData]) => {
                Object.entries(deptData).forEach(([deptKey, batchData]) => {
                  if (JSON.stringify(batchData).includes(user.uid)) {
                    progs.add(progKey);
                    depts.add(deptKey);
                  }
                });
              });
              setAssignedProgs(Array.from(progs));
              setAssignedDepts(Array.from(depts));
            } else {
              setAssignedProgs([]);
              setAssignedDepts([]);
            }
          }, (err) => console.error("Assignments fetch error:", err));
          assignCleanupRef.current = unsub2;
        }
      }, (err) => console.error("User fetch error:", err));
      userCleanupRef.current = unsub1;
    }
    return () => {
      if (userCleanupRef.current) userCleanupRef.current();
      if (assignCleanupRef.current) assignCleanupRef.current();
    };
  }, []);

  // Section Configs Listener
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'batch_sections'), (snap) => {
      const data = {};
      snap.forEach(d => { data[d.id] = d.data(); });
      setSectionConfigs(data);
    }, (err) => console.error("Section configs fetch error:", err));
    return () => unsub();
  }, []);

  const availableSections = useMemo(() => {
    if (!batch || !department || !programme) return [];
    const progKey = formatProgrammeKey(programme);
    const docId = `${progKey}_${sanitizeKey(department)}_${sanitizeKey(batch)}`;
    const cfg = sectionConfigs[docId];
    if (!cfg || !cfg.numSections) return [];
    const count = cfg.numSections;
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    return Array.from({ length: count }, (_, i) => `Sec-${letters[i]}`);
  }, [batch, department, programme, sectionConfigs]);

  useEffect(() => {
    const user = auth.currentUser;
    if (user && programme && department && batch && academicYear && semester) {
      const progKey = formatProgrammeKey(programme);
      const semNum = deriveSemesterNumber(semester);
      const assignmentPath = `subject_assignments/${progKey}/${sanitizeKey(department)}/${sanitizeKey(batch)}/${sanitizeKey(academicYear)}/${semNum}`;
      const assignmentRef = doc(db, 'subject_assignments', progKey, sanitizeKey(department), sanitizeKey(batch), sanitizeKey(academicYear), String(semNum));

      const unsubscribe = onSnapshot(assignmentRef, (snapshot) => {
        if (snapshot.exists()) {
          const assignments = snapshot.data();
          if (userRole === 'Admin' || userRole === 'HOD' || userRole === 'Principal') {
            const allAllocatedCodes = new Set();
            Object.values(assignments).forEach(codes => {
              if (Array.isArray(codes)) codes.forEach(c => allAllocatedCodes.add(c));
            });
            setUserAssignments(Array.from(allAllocatedCodes));
          } else {
            setUserAssignments(assignments[user.uid] || []);
          }
        } else {
          setUserAssignments([]);
        }
      }, (err) => console.error("Assignments fetch error:", err));
      return () => unsubscribe();
    } else if (userAssignments.length > 0) {
      setTimeout(() => setUserAssignments([]), 0);
    }
  }, [programme, department, batch, academicYear, semester, userAssignments.length, userRole]);

  const showAlert = (title, message) => {
    setModal({ show: true, type: 'alert', title, message, onConfirm: null });
  };

  const showConfirm = (title, message, onConfirm) => {
    setModal({ show: true, type: 'confirm', title, message, onConfirm });
  };

  const [removeStudentModal, setRemoveStudentModal] = useState({ show: false, index: null, reason: '', confirmReg: '' });
  const setConsolidationData = () => {};
  const [loadingConsolidation, setLoadingConsolidation] = useState(false);
  const [consolidationChildren, setConsolidationChildren] = useState([]); // [{ key, data, isUniversity, label }]
  const [consolidationView, setConsolidationView] = useState('latest'); // 'latest' | 'overall' | 'final' | examKey
  const [mappingPercentageSplit, setMappingPercentageSplit] = useState({ internal: 100, university: 0 });
  const [mappingDirectIndirectSplit, setMappingDirectIndirectSplit] = useState({ direct: 100, indirect: 0 });
  const [mappingCutoff, setMappingCutoff] = useState("");
  const [mappingThresholds, setMappingThresholds] = useState([]);

  const expectedExams = useMemo(() => {
    if (!programme || !department) return [];
    const progKey = formatProgrammeKey(programme);
    const currentReg = batch ? getRegulationForBatch(progKey, batch) : '';

    // Only iterate distinct CIA config documents, ignoring lookup alias keys (examName, lowercase)
    const seenDocIds = new Set();
    const rawList = [];
    Object.values(ciaConfigs || {}).forEach(c => {
      const docId = c?.id;
      if (docId && !seenDocIds.has(docId)) {
        seenDocIds.add(docId);
        rawList.push(c);
      }
    });

    return rawList.filter(c => {
      if (c.program && formatProgrammeKey(c.program) !== progKey) return false;
      if (c.department && c.department !== department && c.department !== 'Overall') return false;
      if (currentReg && c.regulation && !isRegMatch(c.regulation, currentReg)) return false;
      if (academicYear && c.academicYear && !isAyMatch(c.academicYear, academicYear)) return false;
      return true;
    });
  }, [ciaConfigs, programme, department, batch, academicYear, getRegulationForBatch]);

  //Authoritative current subject code
  const currentSubjectCode = module === "internal" ? internalSubject : (extraSubject || selectedSubject);

  // Dynamic Course Type & Category resolver based on the currently selected subject
  const activeSubjectCourseType = useMemo(() => {
    if (!currentSubjectCode) return "";

    // 1. Direct state if already fetched
    const directType = module === "internal" ? internalSubjectCourseType : extraSubjectCourseType;
    if (directType) return directType;

    // 2. Look up in syllabusData
    if (syllabusData?.semesters && semester) {
      const semNum = deriveSemesterNumber(semester);
      const semSubjects = syllabusData.semesters[semNum] || [];
      const foundSub = semSubjects.find(s => s && (s.code === currentSubjectCode || s.name === currentSubjectCode || currentSubjectCode.startsWith(s.code)));
      const sType = foundSub?.type || foundSub?.category || foundSub?.courseType || foundSub?.subjectType;
      if (sType) return sType;
    }

    // 3. Fallback heuristic from subject string
    const sStr = String(currentSubjectCode).toLowerCase();
    if (/(?:^|[^a-z])(?:lab|laboratory|practical|practicum|studio|drawing)(?:$|[^a-z])/i.test(sStr)) {
      return 'Practical';
    }
    if (/(?:^|[^a-z])(?:project|dissertation|thesis)(?:$|[^a-z])/i.test(sStr)) {
      return 'Project';
    }
    return 'Theory';
  }, [currentSubjectCode, module, internalSubjectCourseType, extraSubjectCourseType, syllabusData, semester]);

  // Expected exams limited to the subject's regulation, academic year, and course type (via Curriculum weightage & cia_configs)
  const consolidationExpectedExams = useMemo(() => {
    const subject = module === 'internal' ? internalSubject : extraSubject;
    if (!subject || !programme || !department) return expectedExams;

    const progKey = formatProgrammeKey(programme);
    const regulation = batch ? getRegulationForBatch(progKey, batch) : '';

    // Robust course type resolution
    const courseType = activeSubjectCourseType || 'Theory';
    const normCourseType = courseType.trim().toLowerCase();

    // 1. Try to get configured active exams from course_type_weightage (Curriculum Course Categories & Weightage)
    const regKeyStrict = sanitizeKeyStrict(regulation);
    const regKey = sanitizeKey(regulation);
    const ayKeyStrict = sanitizeKeyStrict(academicYear);
    const ayKey = sanitizeKey(academicYear);

    const regAyKeyStrict = `${regKeyStrict}_${ayKeyStrict}`;
    const regAyKey = `${regKey}_${ayKey}`;

    let weightageDoc = courseWeightageData[regAyKeyStrict] || courseWeightageData[regAyKey] || courseWeightageData[regKeyStrict] || courseWeightageData[regKey];
    if (!weightageDoc && courseWeightageData) {
      for (const [docId, val] of Object.entries(courseWeightageData)) {
        if (!val || typeof val !== 'object') continue;
        if (isRegMatch(docId, regulation)) {
          if (academicYear && isAyMatch(docId, academicYear)) {
            weightageDoc = val;
            break;
          }
          if (!weightageDoc) weightageDoc = val;
        }
      }
    }
    weightageDoc = weightageDoc || {};

    const ctKey = Object.keys(weightageDoc).find(k => {
      const kl = k.trim().toLowerCase();
      if (kl === normCourseType) return true;
      if (/lab|practical/i.test(normCourseType) && /lab|practical/i.test(kl)) return true;
      return false;
    });
    const ctWeightage = ctKey ? weightageDoc[ctKey] : {};
    const catConfig = ctWeightage?._category_config || {};

    const activeCatEntries = Object.entries(catConfig).filter(([, cConf]) => cConf && cConf.consider_for_internal !== false);

    const allCiaMap = Object.fromEntries(Object.entries(ciaConfigs || {}).map(([id, c]) => [id, { id, ...c }]));

    let candidateExams = [];

    if (activeCatEntries.length > 0) {
      // Collect configured exam IDs from Curriculum weightage
      const seenExamKeys = new Set();
      activeCatEntries.forEach(([, catCfg]) => {
        const examIds = [
          ...Object.keys(catCfg.exam_weightage || {}),
          ...Object.keys(catCfg.exam_marks || {})
        ];
        examIds.forEach(eid => {
          if (seenExamKeys.has(eid)) return;
          seenExamKeys.add(eid);
          const ciaConf = allCiaMap[eid];
          const cand = ciaConf ? { id: eid, ...ciaConf } : (expectedExams.find(ex => normClean(ex.id) === normClean(eid) || normClean(ex.examName) === normClean(eid)) || { id: eid, examName: eid });

          // STRICT FILTER: Practical exams NEVER belong to Theory courses, and Theory exams NEVER belong to Practical courses
          const isExamPractical = cand.isPractical || /practical|lab|observation|record/i.test(cand.examName || cand.id || '');
          if (normCourseType === 'theory' && isExamPractical) return;
          if (normCourseType === 'practical' && !isExamPractical && !cand.isUniversity && !cand.isIndirectAssessment) return;

          candidateExams.push(cand);
        });
      });

      // If university exam (End Semester Exam) is configured/present
      const uniPct = Number(weightageDoc._percentages?.[ctKey || courseType] ?? mappingPercentageSplit?.university ?? 0);
      const eseExams = expectedExams.filter(ex => ex.isUniversity || /end\s*sem|ese|university/i.test(ex.examName || ''));
      if (eseExams.length > 0 && (uniPct > 0 || mappingPercentageSplit?.university > 0 || !catConfig)) {
        eseExams.forEach(ese => {
          const isExamPractical = ese.isPractical || /practical|lab|observation|record/i.test(ese.examName || ese.id || '');
          if (normCourseType === 'theory' && isExamPractical) return;
          if (!candidateExams.some(c => normClean(c.examName || c.id) === normClean(ese.examName || ese.id))) {
            candidateExams.push(ese);
          }
        });
      }
    } else {
      // Fallback: filter expectedExams strictly by course type
      candidateExams = expectedExams.filter(ex => {
        const isExamPractical = ex.isPractical || /practical|lab|observation|record/i.test(ex.examName || ex.id || '');
        if (normCourseType === 'theory' && isExamPractical) return false;
        if (normCourseType === 'practical' && !isExamPractical && !ex.isUniversity && !ex.isIndirectAssessment) return false;

        const ct = (ex.courseTypes || []).map(t => String(t).trim().toLowerCase());
        if (ct.length > 0) {
          return ct.includes(normCourseType);
        }
        return true;
      });
    }

    // Strictly deduplicate candidateExams by normalized exam name
    const uniqueMap = new Map();
    candidateExams.forEach(ex => {
      const name = ex.examName || ex.id;
      const key = normClean(name);
      if (!key) return;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, ex);
      }
    });

    return Array.from(uniqueMap.values());
  }, [expectedExams, internalSubject, extraSubject, activeSubjectCourseType, programme, department, batch, academicYear, courseWeightageData, ciaConfigs, mappingPercentageSplit, getRegulationForBatch, module]);

  const filteredInternalExams = useMemo(() => {
    if (!programme || !department) return [];

    let exams = expectedExams.filter(ex => {
      if (ex.isUniversity) return false;
      if (ex.isIndirectAssessment) return false;
      const hasMarks = enteredInternalExamIds.some(id =>
        id === ex.id || id === ex.examName || (ex.examName && id.toLowerCase() === ex.examName.toLowerCase())
      );
      const subjectCourseType = internalSubjectCourseType;
      const matchesCourseType = !subjectCourseType || !ex.courseTypes || ex.courseTypes.length === 0 || ex.courseTypes.includes(subjectCourseType);
      return hasMarks || matchesCourseType;
    });

    if (enteredInternalExamIds.length > 0) {
      const enteredOnly = expectedExams.filter(ex =>
        !ex.isUniversity && !ex.isIndirectAssessment && enteredInternalExamIds.some(id => id === ex.id || id === ex.examName || (ex.examName && id.toLowerCase() === ex.examName.toLowerCase()))
      );
      if (enteredOnly.length > 0) {
        exams = enteredOnly;
      }
    }

    if (exams.length > 0) {
      const uniqueMap = new Map();
      exams.forEach(ex => {
        const name = ex.examName || ex.id;
        const normKey = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!normKey) return;
        if (!uniqueMap.has(normKey)) {
          uniqueMap.set(normKey, ex);
        }
      });
      const uniqueExams = Array.from(uniqueMap.values()).map(ex => ({
        ...ex,
        // Paper total wins so dropdown MAX tallies with CO MAX sum.
        displayTotal: paperTotals[ex.id] ?? paperTotals[String(ex.examName || '').trim().toLowerCase()] ?? ex.totalMarks,
      }));
      uniqueExams.push({ id: "__overall__", examName: "Overall", totalMarks: 100, displayTotal: 100, isOverall: true });
      return uniqueExams;
    }
    return [];
  }, [expectedExams, programme, department, enteredInternalExamIds, internalSubjectCourseType, paperTotals]);

  // Selected internal exam's effective max (paper total preferred).
  const selectedInternalTotal = useMemo(() => {
    const found = (filteredInternalExams || []).find(e => e.id === selectedInternalExam);
    return found?.displayTotal ?? found?.totalMarks ?? 100;
  }, [filteredInternalExams, selectedInternalExam]);

  const passMarkPct = useMemo(() => {
    const subject = module === 'internal' ? internalSubject : extraSubject;
    if (!subject || !programme || !batch || !syllabusData) return null;
    const semNum = deriveSemesterNumber(semester);
    const subjects = syllabusData?.semesters?.[semNum] || [];
    const subInfo = subjects.find(s => s && (s.code === subject || s.name === subject || subject.startsWith(s.code)));
    const courseType = (module === 'internal' ? internalSubjectCourseType : extraSubjectCourseType) || subInfo?.type || subInfo?.courseType || (/lab|practical/i.test(subject) ? 'Practical' : 'Theory');
    if (!courseType) return null;
    const progKey = formatProgrammeKey(programme);
    const regulation = getRegulationForBatch(progKey, batch);
    if (!regulation) return null;
    const regKey = sanitizeKey(regulation);
    const regKeyStrict = sanitizeKeyStrict(regulation);
    const ayKeyStrict = sanitizeKeyStrict(academicYear);
    const ayKey = sanitizeKey(academicYear);
    const regAyKeyStrict = `${regKeyStrict}_${ayKeyStrict}`;
    const regAyKey = `${regKey}_${ayKey}`;

    const weightageDoc = courseWeightageData[regAyKeyStrict] || courseWeightageData[regAyKey] || courseWeightageData[regKeyStrict] || courseWeightageData[regKey] || {};
    const ctConfig = weightageDoc[courseType] || weightageDoc[Object.keys(weightageDoc).find(k => k.trim().toLowerCase() === courseType.trim().toLowerCase())] || {};
    const passPct = ctConfig._type_pass_mark;
    return passPct != null && passPct !== '' ? Number(passPct) : null;
  }, [module, internalSubject, extraSubject, programme, batch, semester, syllabusData, internalSubjectCourseType, extraSubjectCourseType, courseWeightageData, getRegulationForBatch, academicYear]);

  const allExamsCompleted = useMemo(() => {
    if (consolidationExpectedExams.length === 0) return false;
    // Exclude indirect assessments from the mandatory check
    const mandatoryExams = consolidationExpectedExams.filter(ex => !ex.isIndirectAssessment);

    if (mandatoryExams.length === 0) return false;

    return mandatoryExams.every(examConfig => {
      const exName = normClean(examConfig.examName || '');
      const exId = normClean(examConfig.id || '');

      return consolidationChildren.some(child => {
        const cLabel = normClean(child.label || '');
        const cKey = normClean(child.key || '');
        const cMetaExam = normClean(child.data?._meta?.exam || '');
        const cMetaExamName = normClean(child.data?._meta?.exam_name || '');
        const cMetaQp = normClean(child.data?._meta?.qpaper_name || '');

        const matchesExam = (
          (exName && (cLabel === exName || cMetaExam === exName || cMetaExamName === exName || cMetaQp === exName)) ||
          (exId && (cKey === exId || cLabel === exId || cMetaExam === exId || cMetaExamName === exId || cMetaQp === exId)) ||
          child.label === examConfig.examName ||
          child.key === examConfig.id ||
          child.data?._meta?.exam === examConfig.id ||
          child.data?._meta?.qpaper_name === examConfig.id ||
          child.data?._meta?.exam === examConfig.examName
        );
        const hasMarks = child.data?.students && Object.keys(child.data.students).length > 0;
        return matchesExam && hasMarks;
      });
    });
  }, [consolidationExpectedExams, consolidationChildren]);

  const missingMandatoryExams = useMemo(() => {
    if (!consolidationExpectedExams.length) return [];
    const mandatoryExams = consolidationExpectedExams.filter(ex => !ex.isIndirectAssessment);
    const missing = mandatoryExams.filter(examConfig => {
      const exName = normClean(examConfig.examName || '');
      const exId = normClean(examConfig.id || '');

      const isPresentAndEntered = consolidationChildren.some(child => {
        const cLabel = normClean(child.label || '');
        const cKey = normClean(child.key || '');
        const cMetaExam = normClean(child.data?._meta?.exam || '');
        const cMetaExamName = normClean(child.data?._meta?.exam_name || '');
        const cMetaQp = normClean(child.data?._meta?.qpaper_name || '');

        const matchesExam = (
          (exName && (cLabel === exName || cMetaExam === exName || cMetaExamName === exName || cMetaQp === exName)) ||
          (exId && (cKey === exId || cLabel === exId || cMetaExam === exId || cMetaExamName === exId || cMetaQp === exId)) ||
          child.label === examConfig.examName ||
          child.key === examConfig.id ||
          child.data?._meta?.exam === examConfig.id ||
          child.data?._meta?.qpaper_name === examConfig.id ||
          child.data?._meta?.exam === examConfig.examName
        );
        const hasMarks = child.data?.students && Object.keys(child.data.students).length > 0;
        return matchesExam && hasMarks;
      });
      return !isPresentAndEntered;
    });

    // Strictly deduplicate by normalized exam name
    const seen = new Set();
    const uniqueMissing = [];
    missing.forEach(ex => {
      const name = ex.examName || ex.id;
      const key = normClean(name);
      if (!key || seen.has(key)) return;
      seen.add(key);
      uniqueMissing.push(ex);
    });
    return uniqueMissing;
  }, [consolidationExpectedExams, consolidationChildren]);

  const getAcademicYears = () => {
    if (!batch) return [];
    const [startYear] = batch.split("-").map(Number);
    const progKey = formatProgrammeKey(programme);
    const duration = durations[progKey] || 4;
    const years = [];
    for (let i = 0; i < duration; i++) {
      years.push(`${startYear + i}-${startYear + i + 1}`);
    }
    return years;
  };

  const hasAssignments = assignedProgs.length > 0;

  const filteredProgrammes = Object.keys(PROGRAMME_DEPARTMENTS).filter(prog => {
    if (hasAssignments) return assignedProgs.includes(formatProgrammeKey(prog));
    return true;
  });

  const filteredDepartments = (PROGRAMME_DEPARTMENTS[programme] || []).filter(dept => {
    if (hasAssignments) return assignedDepts.includes(sanitizeKey(dept));
    return true;
  });

  const getSemesters = () => {
    if (!academicYear || !batch) return [];
    const [batchStart] = batch.split("-").map(Number);
    const [yearStart] = academicYear.split("-").map(Number);
    const yearIndex = yearStart - batchStart;

    const sem1 = (yearIndex * 2) + 1;
    const sem2 = (yearIndex * 2) + 2;

    const allSems = [sem1, sem2];

    const getLabel = (num) => {
      const suffixes = ["th", "st", "nd", "rd", "th", "th", "th", "th", "th"];
      const suffix = suffixes[num] || "th";
      return `${num}${suffix} Semester`;
    };

    return allSems.map(getLabel);
  };

  const getQPFilterOptions = (field) => {
    if (!questionPapers.length) return [];

    let filtered = questionPapers;
    if (userAssignments.length > 0) {
      filtered = filtered.filter(qp => {
        const code = getQpSubjectCode(qp);
        return userAssignments.includes(code) || userAssignments.includes(qp.subject);
      });
    }
    if (field === 'academic_year') filtered = filtered.filter(qp => !batch || qp.batch === batch);
    if (field === 'semester') filtered = filtered.filter(qp => (!batch || qp.batch === batch) && (!academicYear || qp.academic_year === academicYear));
    if (field === 'subject') filtered = filtered.filter(qp => (!batch || qp.batch === batch) && (!academicYear || qp.academic_year === academicYear) && (!semester || getSemesterLabel(qp.semester) === getSemesterLabel(deriveSemesterNumber(semester))));
    if (field === 'exam') filtered = filtered.filter(qp => (!batch || qp.batch === batch) && (!academicYear || qp.academic_year === academicYear) && (!semester || getSemesterLabel(qp.semester) === getSemesterLabel(deriveSemesterNumber(semester))) && (!selectedSubject || getQpSubjectDisplay(qp) === selectedSubject));

    const options = [...new Set(filtered.map(qp => {
      if (field === 'semester') {
        const num = qp.semester;
        const suffixes = ["th", "st", "nd", "rd", "th", "th", "th", "th", "th"];
        const suffix = suffixes[parseInt(num)] || "th";
        return `${num}${suffix} Semester`;
      }
      if (field === 'subject') return getQpSubjectDisplay(qp);
      if (field === 'exam') {
        // Use exam_name if available, otherwise look up from ciaConfigs using qpaper_name as config ID
        if (qp.exam_name) return qp.exam_name;
        const configId = qp.qpaper_name;
        const examName = ciaConfigs[configId]?.examName || configId;
        return examName;
      }
      return qp[field];
    }))].sort((a, b) => {
      if (field === 'semester') {
        return deriveSemesterNumber(a) - deriveSemesterNumber(b);
      }
      if (typeof a === 'string') return a.localeCompare(b);
      return a - b;
    });

    return options;
  };

  const handleStudentChange = (index, field, value) => {
    const newStudents = [...students];
    newStudents[index][field] = value;
    setStudents(newStudents);
  };

  const dragIndex = useRef(null);

  const handleDragStart = (idx) => (e) => {
    dragIndex.current = idx;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', idx);
    setTimeout(() => e.target.closest('tr').classList.add('opacity-50'), 0);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (idx) => (e) => {
    e.preventDefault();
    const fromIdx = dragIndex.current;
    if (fromIdx === null || fromIdx === idx) return;
    const newStudents = [...students];
    const [moved] = newStudents.splice(fromIdx, 1);
    newStudents.splice(idx, 0, moved);
    setStudents(newStudents);
    dragIndex.current = null;
  };

  const handleDragEnd = () => {
    document.querySelectorAll('tr.opacity-50').forEach(el => el.classList.remove('opacity-50'));
    dragIndex.current = null;
  };

  const handleAddRow = (index) => {
    const newStudents = [...students];
    newStudents.splice(index + 1, 0, { reg: "", name: "", regNo: "", status: "active" });
    setStudents(newStudents);
  };

  const handleToggleStudentStatus = async (index) => {
    const student = students[index];
    if (!student || !student.reg) return;
    const currentStatus = student.status || "active";
    const newStatus = currentStatus === "inactive" ? "active" : "inactive";

    // 1. Update local state immediately
    const newStudents = [...students];
    newStudents[index] = { ...student, status: newStatus };
    setStudents(newStudents);

    // 2. Persist to Firestore students collection
    if (!batch || !programme || !department) return;
    const progKey = formatProgrammeKey(programme);
    const sectionSuffix = section ? `_${sanitizeKey(section)}` : '';
    const studentDocId = `${sanitizeKey(batch)}_${progKey}_${sanitizeKey(department)}${sectionSuffix}`;
    const studentRef = doc(db, 'students', studentDocId);
    const selSemNum = deriveSemesterNumber(semester);
    const semKey = (academicYear && selSemNum != null) ? `${academicYear}_${selSemNum}` : null;

    try {
      const snap = await getDoc(studentRef);
      const snapData = snap.exists() ? snap.data() : {};
      const updatePayload = {};

      if (selSemNum != null) {
        // Debarred / Inactive from this semester onwards (e.g. from 6th sem onwards: Sem 6, 7, 8 excluded; Sem 1 to 5 active)
        const existingInactiveFromSem = snapData._inactiveFromSem ? { ...snapData._inactiveFromSem } : {};
        if (newStatus === "inactive") {
          existingInactiveFromSem[student.reg] = selSemNum;
        } else {
          delete existingInactiveFromSem[student.reg];
        }
        updatePayload._inactiveFromSem = existingInactiveFromSem;

        if (semKey) {
          const existingStatusBySem = snapData._statusBySem ? { ...snapData._statusBySem } : {};
          existingStatusBySem[semKey] = {
            ...(existingStatusBySem[semKey] || {}),
            [student.reg]: newStatus
          };
          updatePayload._statusBySem = existingStatusBySem;
        }
      } else if (academicYear) {
        // Targeted academic year inactivation
        const existingStatusByAY = snapData._statusByAY ? { ...snapData._statusByAY } : {};
        existingStatusByAY[academicYear] = {
          ...(existingStatusByAY[academicYear] || {}),
          [student.reg]: newStatus
        };
        updatePayload._statusByAY = existingStatusByAY;
      } else {
        // Global inactivation (All Academic Years & All Semesters)
        const existingStatus = snapData._status ? { ...snapData._status } : {};
        existingStatus[student.reg] = newStatus;
        updatePayload._status = existingStatus;
      }

      await setDoc(studentRef, updatePayload, { merge: true });

      setSuccessMessage(`Student ${student.name || student.reg} is now ${newStatus === 'active' ? 'Active' : 'Inactive'}${semKey ? ` in ${semester}` : (academicYear ? ` in AY ${academicYear}` : '')}.`);
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    } catch (err) {
      console.error("Failed to update student status:", err);
      showAlert("Error", "Failed to update status in database.");
    }
  };

  const handleRemoveRow = (index) => {
    setRemoveStudentModal({ show: true, index, reason: '', confirmReg: '' });
  };

  const confirmRemoveRow = () => {
    const { index, reason, confirmReg } = removeStudentModal;
    const student = students[index];

    if (confirmReg !== student.reg) {
      showAlert("Error", "Register number does not match. Deletion cancelled.");
      return;
    }

    if (!reason.trim()) {
      showAlert("Error", "Please provide a reason for removal.");
      return;
    }

    const newStudents = students.filter((_, i) => i !== index);
    setStudents(newStudents);
    setRemoveStudentModal({ show: false, index: null, reason: '', confirmReg: '' });
  };

  const getSemesterLabel = (semNum) => {
    const labels = {
      "1": "I", "2": "II", "3": "III", "4": "IV", "5": "V", "6": "VI", "7": "VII", "8": "VIII", "9": "IX", "10": "X"
    };
    return labels[String(semNum)] || semNum;
  };

  const getYearLabel = (semNum) => {
    const labels = {
      "1": "I", "2": "I", "3": "II", "4": "II", "5": "III", "6": "III", "7": "IV", "8": "IV", "9": "V", "10": "V"
    };
    return labels[String(semNum)] || "";
  };

  const renderQuestionPaper = useCallback((qp) => {
    if (!qp) return "";
    return getQuestionPaperHTML(qp, modalCourseOutcomes, facultySignatureForQP, '', ciaConfigs, null, '', '');
  }, [modalCourseOutcomes, facultySignatureForQP, ciaConfigs]);

  useEffect(() => {
    if (!showQPModal || !selectedQP) return;
    const fetchQPDetails = async () => {
      const savedCos = selectedQP.course_outcomes || selectedQP.courseOutcomes;
      if (Array.isArray(savedCos) && savedCos.length > 0) setModalCourseOutcomes(savedCos);

      const sanitizeKeyStrict = (k) => k ? String(k).replace(/[.#$[\]/ ]/g, '_') : '';
      const progKey = formatProgrammeKey(selectedQP.programme);
      const regulation = getRegulationForBatch(progKey, selectedQP.batch);
      if (regulation) {
        const parsedSubj = parseSubjectField(selectedQP.subject);
        const subjCode = parsedSubj.code || selectedQP.subject || '';
        const deptKey = sanitizeKey(selectedQP.department);
        const regKey = sanitizeKey(regulation);
        const subjKey = sanitizeKey(subjCode);
        const ayKey = sanitizeKey(selectedQP.academic_year);
        let fetchedCOs = [];

        try {
          const coDocId = `${deptKey}_${regKey}_${subjKey}_${ayKey}`;
          const coSnap = await getDoc(doc(db, 'course_outcomes', coDocId));
          if (coSnap.exists()) {
            const data = coSnap.data();
            fetchedCOs = Object.entries(data)
              .filter(([k]) => k.toUpperCase().startsWith('CO'))
              .map(([code, val]) => ({ code: code.toUpperCase(), description: typeof val === 'object' && val !== null ? val.description : val }))
              .sort((a, b) => (parseInt(a.code.replace(/\D/g, ''), 10) || 0) - (parseInt(b.code.replace(/\D/g, ''), 10) || 0));
          }
        } catch (e) { /* ignore */ }

        if (fetchedCOs.length === 0) {
          const altKeys = [`${deptKey}_${regKey}_${subjKey}`, `${regKey}_${subjKey}`, `${subjKey}`];
          for (const key of altKeys) {
            try {
              const altSnap = await getDoc(doc(db, 'course_outcomes', key));
              if (altSnap.exists()) {
                const altData = altSnap.data();
                const altCOs = Object.entries(altData)
                  .filter(([k]) => k.toUpperCase().startsWith('CO'))
                  .map(([code, val]) => ({ code: code.toUpperCase(), description: typeof val === 'object' && val !== null ? val.description : val }))
                  .sort((a, b) => (parseInt(a.code.replace(/\D/g, ''), 10) || 0) - (parseInt(b.code.replace(/\D/g, ''), 10) || 0));
                if (altCOs.length > 0) { fetchedCOs = altCOs; break; }
              }
            } catch (_) { /* skip */ }
          }
        }

        const hasPlaceholder = fetchedCOs.length > 0 && fetchedCOs.every(co => !co.description || co.description.toUpperCase() === co.code.toUpperCase());
        if (hasPlaceholder || fetchedCOs.length === 0) {
          const fbDeptStrict = sanitizeKeyStrict(selectedQP.department);
          const fbSubjStrict = sanitizeKeyStrict(subjCode);
          const fbRegStrict = sanitizeKeyStrict(regulation);
          const courseKeyCandidates = [
            `${progKey}_${fbDeptStrict}_${fbRegStrict}_${fbSubjStrict}`,
            `${progKey}_${deptKey}_${regKey}_${subjKey}`,
            `${progKey}_Overall_${fbRegStrict}_${fbSubjStrict}`,
          ];
          for (const key of courseKeyCandidates) {
            try {
              const cSnap = await getDoc(doc(db, 'courses', key));
              if (cSnap.exists()) {
                const bd = cSnap.data();
                if (bd.co && Array.isArray(bd.co)) {
                  fetchedCOs = bd.co.map(c => ({ code: c.id, description: c.description || '' }))
                    .sort((a, b) => (parseInt(String(a.code || '').replace(/\D/g, ''), 10) || 0) - (parseInt(String(b.code || '').replace(/\D/g, ''), 10) || 0));
                  break;
                }
              }
            } catch (_) { /* skip */ }
          }
        }

        if (fetchedCOs.length > 0) {
          const fetchedHasRealDescs = fetchedCOs.some(co => {
            const d = (co.description || '').trim();
            return d && d.toUpperCase() !== co.code.toUpperCase();
          });
          if (fetchedHasRealDescs) setModalCourseOutcomes(fetchedCOs);
        }
      }
      if (selectedQP.forwarded_by) {
        try {
          const snap = await getDoc(doc(db, 'users', selectedQP.forwarded_by));
          if (snap.exists()) setFacultySignatureForQP(snap.data().signatureUrl || '');
        } catch (e) { /* ignore */ }
      }
    };
    fetchQPDetails();
  }, [showQPModal, selectedQP, getRegulationForBatch]);

  useEffect(() => {
    if (!showQPModal || !selectedQP) return;
    const container = document.querySelector('.qp-print-wrapper');
    typesetMath(container);
  }, [showQPModal, selectedQP, modalCourseOutcomes]);

  const handleDownloadQP = async (qp) => {
    try {
      const content = renderQuestionPaper(qp);
      const printWindow = window.open('', '_blank', 'width=900,height=1200');
      if (!printWindow) { showToast('Please allow popups to download PDF.', 'error'); return; }

      const printHtml = buildQuestionPaperPrintShell(content, qp.qpaper_name || 'Question Paper');
      printWindow.document.write(printHtml);
      printWindow.document.close();
    } catch (err) {
      console.error('PDF export failed:', err);
      showToast('PDF export failed. Please try again.', 'error');
    }
  };

  // Fetch Students when filters change
  useEffect(() => {
    if ((module === "students" || module === "consolidation" || module === "log-report" || module === "internal") && programme && department && batch) {
      const progKey = formatProgrammeKey(programme);
      const sectionSuffix = section ? `_${sanitizeKey(section)}` : '';
      const studentDocId = `${sanitizeKey(batch)}_${progKey}_${sanitizeKey(department)}${sectionSuffix}`;
      const studentRef = doc(db, 'students', studentDocId);
      const sectionIndexRef = section ? doc(db, 'student_section_index', studentDocId) : null;
      let cancelled = false;

      const unsubscribe = onSnapshot(studentRef, (snapshot) => {
        const data = snapshot.data();
        if (data) {
          let studentList = Object.entries(data)
            .filter(([key]) => !key.startsWith('_'))
            .map(([reg, nameVal]) => ({ reg, name: typeof nameVal === 'object' ? (nameVal.name || 'Unknown') : nameVal }));

          const order = data._order || data.order;

          (async () => {
            let hasSectionIndex = false;
            if (sectionIndexRef && !cancelled) {
              try {
                const snap = await getDoc(sectionIndexRef);
                if (snap.exists() && !cancelled) {
                  hasSectionIndex = true;
                  const sectionIndexData = snap.data();
                  studentList = studentList.map(s => ({
                    ...s,
                    admNo: s.reg,
                    regNo: String(sectionIndexData[s.reg]?.regNo || "").trim()
                  }));
                }
              } catch (e) { }
            }
              if (!cancelled) {
              if (!hasSectionIndex) {
                studentList = studentList.map(s => ({ ...s, admNo: "", regNo: s.reg }));
              }
              // Apply any regNo overrides stored in _regNos
              const regNos = data._regNos || {};
              if (Object.keys(regNos).length > 0) {
                studentList = studentList.map(s => ({
                  ...s,
                  regNo: String(regNos[s.reg] || s.regNo || "").trim()
                }));
              }
              // Filter by joining academic year — students only show from their joining AY onwards
              const joiningAY = data._joiningAY || {};
              if (academicYear) {
                studentList = studentList.filter(s => {
                  let jAY = joiningAY[s.reg];
                  if (!jAY) return true;
                  if (jAY.includes("-") && Math.abs(parseInt(jAY.split("-")[1], 10) - parseInt(jAY.split("-")[0], 10)) > 1) {
                    const startMatch = jAY.match(/\b(19\d{2}|20\d{2})\b/);
                    if (startMatch) {
                      const startYr = parseInt(startMatch[1], 10);
                      jAY = `${startYr}-${startYr + 1}`;
                    }
                  }
                  return jAY <= academicYear;
                });
              }

              // Filter by joining semester — students only show from their joining Semester onwards
              const joiningSem = data._joiningSem || {};
              const selSemNum = deriveSemesterNumber(semester);
              if (selSemNum != null) {
                studentList = studentList.filter(s => {
                  const jSem = joiningSem[s.reg] ?? data._student_data?.[s.reg]?.joiningSem ?? (data._student_data?.[s.reg]?.admissionType === 'Lateral Entry' ? 3 : 1);
                  if (jSem != null && Number(jSem) > Number(selSemNum)) {
                    return false;
                  }
                  return true;
                });
              }

              // Resolve student active/inactive status (default is active)
              const semKey = (academicYear && selSemNum != null) ? `${academicYear}_${selSemNum}` : null;
              const statusBySem = (data._statusBySem && semKey) ? data._statusBySem[semKey] : null;
              const studentStatus = data._status || {};
              const statusByAY = (data._statusByAY && academicYear) ? data._statusByAY[academicYear] : null;
              const inactiveFromSem = data._inactiveFromSem || {};
              studentList = studentList.map(s => {
                let st = "active";
                const inactSem = inactiveFromSem[s.reg];
                if (selSemNum != null && inactSem != null && Number(selSemNum) >= Number(inactSem)) {
                  // Inactive from this semester onwards (e.g. from Sem 6 onwards)
                  st = "inactive";
                } else if (statusBySem && (statusBySem[s.reg] === "inactive" || statusBySem[s.reg] === false)) {
                  st = "inactive";
                } else if (statusByAY && (statusByAY[s.reg] === "inactive" || statusByAY[s.reg] === false)) {
                  st = "inactive";
                } else if (!statusBySem && !statusByAY && inactSem == null && (studentStatus[s.reg] === "inactive" || studentStatus[s.reg] === false)) {
                  st = "inactive";
                }
                return {
                  ...s,
                  status: st
                };
              });

              // Filter by course enrolments for subject-specific modules
              if ((module === "consolidation" || module === "internal" || module === "log-report") && selectedSubject && academicYear && semester) {
                const subjectCode = selectedSubject.split(' - ')[0];
                const enrolDocId = `${formatProgrammeKey(programme)}_${sanitizeKey(department)}_${sanitizeKey(batch)}_${sanitizeKey(academicYear)}_${deriveSemesterNumber(semester)}_${sanitizeKey(subjectCode)}`;
                try {
                  const enrolSnap = await getDoc(doc(db, 'course_enrolments', enrolDocId));
                  if (enrolSnap.exists()) {
                    const enrolledData = enrolSnap.data();
                    const enrolledKeys = new Set(Object.keys(enrolledData).filter(k => enrolledData[k]));
                    studentList = studentList.filter(s => enrolledKeys.has(s.reg));
                  }
                } catch (e) {
                  console.warn('Enrollment filter failed, showing all students:', e);
                }
              }
              // Sort by regNo (displayed value) first, then by reg via _order
              studentList.sort((a, b) => String(a.regNo || a.reg).trim().localeCompare(String(b.regNo || b.reg).trim(), undefined, { numeric: true, sensitivity: 'base' }));
              setStudents(studentList);
              setLoadingStudents(false);
            }
          })();
        } else {
          if (!cancelled) {
            setStudents([]);
            setLoadingStudents(false);
          }
        }
      }, (error) => {
        if (!cancelled) {
          console.error("RTDB Fetch Error:", error);
          setLoadingStudents(false);
        }
      });

      return () => {
        cancelled = true;
        unsubscribe();
      };
    }
  }, [module, programme, department, batch, section, selectedSubject, semester, academicYear]);

  // Fetch Syllabus when filters change
  useEffect(() => {
    if ((module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator" || module === "internal") && programme && department && batch && semester) {
      const progKey = formatProgrammeKey(programme);
      const regulation = getRegulationForBatch(progKey, batch);
      if (!regulation) return; // Wait until regulation is loaded // Ensure regulation is available
      const syllabusDocId = `${progKey}_${sanitizeKey(department)}_${sanitizeKey(regulation)}`;
      const syllabusRef = doc(db, 'syllabus_data', syllabusDocId); // Firestore doc reference

      const unsubscribe = onSnapshot(syllabusRef, (snapshot) => { // Use onSnapshot for real-time updates
        const data = snapshot.data(); // Use .data() for Firestore documents
        if (data) {
          setSyllabusData(data);
        } else {
          setSyllabusData(null);
        }
        setLoadingSyllabus(false);
      }, (error) => {
        console.error("Syllabus Fetch Error:", error);
        setLoadingSyllabus(false);
      });

      return () => unsubscribe();
    }
  }, [module, programme, department, batch, semester, getRegulationForBatch]);

  // Fetch Question Papers when filters change
  useEffect(() => {
    if (module === "question-paper-generator" && programme && department) {
      const qpRef = collection(db, 'generated_qps');
      const subUnsubs = [];

      const fetchSubCollections = async (snapshot) => {
        const allQPs = [];

        for (const docSnap of snapshot.docs) {
          const parentId = docSnap.id;
          const parentData = docSnap.data();

          // Read from parent doc fields (full data stored here)
          if (parentData) {
            Object.entries(parentData).forEach(([vId, qp]) => {
              if (qp && typeof qp === 'object' && qp.programme === programme && qp.department === department) {
                allQPs.push({ ...qp, id: vId, compositeKey: parentId });
              }
            });
          }
        }

        allQPs.sort((a, b) => new Date(b.saved_at) - new Date(a.saved_at));
        setQuestionPapers(allQPs);
        setLoadingQPs(false);
      };

      const unsubscribe = onSnapshot(qpRef, (snapshot) => {
        fetchSubCollections(snapshot);
      }, (error) => {
        console.error("QP Fetch Error:", error);
        setLoadingQPs(false);
      });

      return () => {
        unsubscribe();
        subUnsubs.forEach(u => u());
      };
    }
  }, [module, programme, department]);

  // Fetch Consolidation Data
  useEffect(() => {
    if (!(module === "consolidation" || module === "log-report") || !programme || !department || !batch || !academicYear || !semester || !extraSubject || !students.length) {
      setConsolidationChildren([]);
      setConsolidationData(null);
      setLoadingConsolidation(false);
      return;
    }

    const batchDisplay = batch ? formatBatchDisplay(batch) : '';
    const batchVariants = Array.from(new Set([batch, batchDisplay].filter(Boolean)));
    const candidateCoIds = batchVariants.map(bVal => {
      const parts = [bVal, programme, department, extraSubject, academicYear, semester].map(sanitizeKey);
      return parts.join('_') + (section ? `_${sanitizeKey(section)}` : '');
    });
    const coAttainmentDocId = candidateCoIds[0];
    const rootDataById = {};
    const examDocsById = {};

    // Fallback children built straight from `marks` docs (for mark entries saved
    // before the co_attainment write existed, or under legacy QP-ID exam slots).
    // Keyed by coAttainmentDocId so later listener re-fires keep including them.
    const buildChildren = () => {
      let children = [];
      const examDocs = Object.values(examDocsById).flat();

      // Add subcollection exam docs (primary format from MarkEntry)
      examDocs.forEach(eDoc => {
        const eData = eDoc.data();
        const m = eData._meta || {};
        let label = m.exam_name || m.exam || m.qpaper_name || eDoc.id;
        if (m.exam && ciaConfigs[m.exam]?.examName) label = ciaConfigs[m.exam].examName;
        else if (m.qpaper_name && ciaConfigs[m.qpaper_name]?.examName) label = ciaConfigs[m.qpaper_name].examName;

        const isUniversity = !!(
          m.is_university ||
          (m.qpaper_name && ciaConfigs[m.qpaper_name] && (ciaConfigs[m.qpaper_name].is_university || ciaConfigs[m.qpaper_name].isUniversity)) ||
          (m.exam && ciaConfigs[m.exam] && (ciaConfigs[m.exam].is_university || ciaConfigs[m.exam].isUniversity)) ||
          String(m.exam || '').toLowerCase().includes('uni') ||
          String(m.qpaper_name || '').toLowerCase().includes('uni')
        );
        const isIndirect = !!(
          m.isIndirectAssessment ||
          m.is_indirect ||
          m.isIndirect ||
          (m.qpaper_name && (ciaConfigs[m.qpaper_name]?.isIndirectAssessment || ciaConfigs[m.qpaper_name]?.isIndirect)) ||
          (m.exam && (ciaConfigs[m.exam]?.isIndirectAssessment || ciaConfigs[m.exam]?.isIndirect)) ||
          (m.exam_name && (ciaConfigs[m.exam_name]?.isIndirectAssessment || ciaConfigs[m.exam_name]?.isIndirect)) ||
          /indirect|survey|exit|ces/i.test(String(label || m.exam || m.exam_name || eDoc.id || '')) ||
          Object.values(ciaConfigs || {}).some(cfg => 
            (cfg?.isIndirectAssessment || cfg?.isIndirect) && (
              cfg?.examName === m.exam ||
              cfg?.examName === m.exam_name ||
              cfg?.examName === label ||
              (cfg?.examName && String(label || m.exam || '').toLowerCase().includes(String(cfg.examName).toLowerCase()))
            )
          )
        );
        children.push({ key: eDoc.id, data: eData, isUniversity, isIndirect, label });
      });

      // Add legacy root doc data if exists
      Object.values(rootDataById).forEach(rootData => {
        if (rootData?.co_max_marks || rootData?.students) {
          const m = rootData._meta || {};
          let label = m.exam || m.exam_name || 'Legacy';
          const isUniversity = !!(
            m.is_university ||
            (m.qpaper_name && ciaConfigs[m.qpaper_name] && (ciaConfigs[m.qpaper_name].is_university || ciaConfigs[m.qpaper_name].isUniversity)) ||
            (m.exam && ciaConfigs[m.exam] && (ciaConfigs[m.exam].is_university || ciaConfigs[m.exam].isUniversity)) ||
            String(m.exam || '').toLowerCase().includes('uni') ||
            String(m.qpaper_name || '').toLowerCase().includes('uni')
          );
          const isIndirect = !!(
            m.isIndirectAssessment ||
            m.is_indirect ||
            m.isIndirect ||
            (m.qpaper_name && (ciaConfigs[m.qpaper_name]?.isIndirectAssessment || ciaConfigs[m.qpaper_name]?.isIndirect)) ||
            (m.exam && (ciaConfigs[m.exam]?.isIndirectAssessment || ciaConfigs[m.exam]?.isIndirect)) ||
            (m.exam_name && (ciaConfigs[m.exam_name]?.isIndirectAssessment || ciaConfigs[m.exam_name]?.isIndirect)) ||
            /indirect|survey|exit|ces/i.test(String(label || m.exam || m.exam_name || '')) ||
            Object.values(ciaConfigs || {}).some(cfg => 
              (cfg?.isIndirectAssessment || cfg?.isIndirect) && (
                cfg?.examName === m.exam ||
                cfg?.examName === m.exam_name ||
                cfg?.examName === label ||
                (cfg?.examName && String(label || m.exam || '').toLowerCase().includes(String(cfg.examName).toLowerCase()))
              )
            )
          );
          children.push({ key: '_legacy', data: rootData, isUniversity, isIndirect, label });
        }
      });

      // Add all fallback children from marks collection so childQualityScore deduplication
      // can pick the valid marks doc over stale/inconsistent legacy push-ID co_attainment docs.
      const fbCached = marksFallbackRef.current[coAttainmentDocId];
      const fbByNormRef = {};
      if (Array.isArray(fbCached)) {
        // If a co_attainment doc has inflated co_max_marks (e.g. 180 from legacy Either/Or
        // double-counting) while marksFallback derived a valid smaller total (e.g. 100),
        // heal the co_max_marks in-memory so Consolidation displays the true paper max.
        fbCached.forEach(fbChild => {
          const n = String(fbChild.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (n) fbByNormRef[n] = fbChild;
          children.push(fbChild);
        });
        children.forEach(c => {
          if (String(c.key || '').startsWith('marks_')) return;
          if (c.data?._meta?.practical_eval_mode === 'per_student_q') return;
          const n = String(c.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const fbMatch = fbByNormRef[n];
          if (!fbMatch) return;
          const cSum = Object.values(c.data?.co_max_marks || {}).reduce((s, v) => s + (Number(v) || 0), 0);
          const fbSum = Object.values(fbMatch.data?.co_max_marks || {}).reduce((s, v) => s + (Number(v) || 0), 0);
          const maxStTotal = Math.max(0, ...Object.values(c.data?.students || {}).map(st => Number(st?.total || 0) || 0));
          if (fbSum > 0 && cSum > fbSum && (maxStTotal <= 0 || fbSum >= maxStTotal)) {
            c.data = { ...c.data, co_max_marks: { ...fbMatch.data.co_max_marks } };
          }
        });
      } else if (marksFallbackRef.current[coAttainmentDocId] === undefined) {
        marksFallbackRef.current[coAttainmentDocId] = 'loading';
        scanMarksForConsolidation().then(fb => {
          marksFallbackRef.current[coAttainmentDocId] = fb;
          if (fb && fb.length > 0) buildChildren();
          else setLoadingConsolidation(false);
        });
      }

      if (children.length === 0) {
        if (marksFallbackRef.current[coAttainmentDocId] !== 'loading') {
          setLoadingConsolidation(false);
        }
        setConsolidationChildren([]);
        setConsolidationData(null);
        return;
      }

      // Deduplicate children strictly by normalized label so no duplicate exam ever appears.
      // Prefer valid non-push-ID / consistent co_max_marks docs over stale legacy push-ID docs.
      const seenLabels = new Set();
      const uniqueChildren = [];
      const childQualityScore = (c) => {
        const keyStr = String(c.key || '');
        const isPushId = /^-[A-Za-z0-9_-]{15,}$/.test(keyStr);
        const coMaxSum = Object.values(c.data?.co_max_marks || {}).reduce((s, v) => s + (Number(v) || 0), 0);
        const maxStudentTotal = Math.max(0, ...Object.values(c.data?.students || {}).map(st => Number(st?.total || 0) || 0));
        const hasConsistentMax = coMaxSum > 0 && (maxStudentTotal <= 0 || coMaxSum >= maxStudentTotal);
        return (hasConsistentMax ? 2 : 0) + (!isPushId ? 1 : 0);
      };
      children.sort((a, b) => {
        const qa = childQualityScore(a);
        const qb = childQualityScore(b);
        if (qb !== qa) return qb - qa;
        const ta = new Date(a.data._meta?.updated_at || a.data._meta?.saved_at || 0).getTime();
        const tb = new Date(b.data._meta?.updated_at || b.data._meta?.saved_at || 0).getTime();
        return tb - ta;
      });

      children.forEach(c => {
        const norm = String(c.label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!norm) return;
        if (seenLabels.has(norm)) return;
        seenLabels.add(norm);
        uniqueChildren.push(c);
      });

      // Natural alphanumeric sort: Assignment 1, Assignment 2, IA 1, IA 2
      uniqueChildren.sort((a, b) => {
        return String(a.label || '').localeCompare(String(b.label || ''), undefined, { numeric: true, sensitivity: 'base' });
      });

      // Enrich children with matching marks doc data (grade, gradePoint, gpa, overall, total, entry_mode)
      uniqueChildren.forEach(child => {
        const normChild = String(child.label || child.key || child.data?._meta?.exam || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const matchedMark = marksCacheRef.current[normChild] || Object.values(marksCacheRef.current).find(m => {
          const mNorm = String(m._meta?.exam || m._meta?.exam_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return mNorm && (mNorm === normChild || normChild.includes(mNorm) || mNorm.includes(normChild));
        });

        if (matchedMark) {
          if (!child.data._meta) child.data._meta = {};
          if (!child.data._meta.entry_mode && (matchedMark._meta?.entry_mode || matchedMark._meta?.mark_type)) {
            child.data._meta.entry_mode = matchedMark._meta?.entry_mode || matchedMark._meta?.mark_type;
          }
          if (!child.data._meta.mark_type && matchedMark._meta?.mark_type) {
            child.data._meta.mark_type = matchedMark._meta.mark_type;
          }
          const mStuds = matchedMark.students || {};
          if (child.data.students) {
            Object.entries(child.data.students).forEach(([reg, sEntry]) => {
              const ms = mStuds[reg];
              if (ms) {
                if (sEntry.grade === undefined && ms.grade !== undefined) sEntry.grade = ms.grade;
                if (sEntry.gradePoint === undefined && (ms.gradePoint !== undefined || ms.gpa !== undefined)) sEntry.gradePoint = ms.gradePoint ?? ms.gpa;
                if (sEntry.gpa === undefined && (ms.gpa !== undefined || ms.gradePoint !== undefined)) sEntry.gpa = ms.gpa ?? ms.gradePoint;
                if (sEntry.overall === undefined && ms.overall !== undefined) sEntry.overall = ms.overall;
                if (sEntry.total === undefined && ms.total !== undefined) sEntry.total = ms.total;
                if (ms.absent) sEntry.absent = true;
                if (!sEntry._coMax && ms._coMax && typeof ms._coMax === 'object') {
                  sEntry._coMax = ms._coMax;
                }
                const qpCfg = child.data._meta?._bestQpConfig || fbByNormRef?.[normChild]?.data?._meta?._bestQpConfig;
                if (!sEntry._coMax && ms.assignedQNo && qpCfg?.practical_eval_mode === 'per_student_q' && Array.isArray(qpCfg.assignment_config) && qpCfg.assignment_config.length > 0) {
                  const rubricsSum = (Array.isArray(qpCfg.rubrics) ? qpCfg.rubrics : []).reduce((s, r) => s + (Number(r?.maxMarks) || 0), 0);
                  if (rubricsSum > 0) {
                    const qIdx = Math.max(0, Math.min(qpCfg.assignment_config.length - 1, (Number(ms.assignedQNo) || 1) - 1));
                    const valid = (qpCfg.assignment_config[qIdx]?.mappings || []).filter(m => m?.co && /^CO\d+/i.test(String(m.co).trim()));
                    const totalW = valid.reduce((s, m) => s + (parseInt(m?.marks, 10) || 0), 0);
                    const computedCoMax = {};
                    valid.forEach(m => {
                      const coKey = String(m.co).trim().toUpperCase();
                      const share = totalW > 0 ? Math.round(rubricsSum * ((parseInt(m?.marks, 10) || 0) / totalW)) : Math.round(rubricsSum / valid.length);
                      computedCoMax[coKey] = (computedCoMax[coKey] || 0) + share;
                    });
                    if (Object.keys(computedCoMax).length > 0) sEntry._coMax = computedCoMax;
                  }
                }
              }
            });
          }
        }
      });

      setConsolidationChildren(uniqueChildren);

      // Default: if current consolidationView is 'latest' or not set, pick latest INTERNAL child if available
      setConsolidationView(prevView => {
        if (prevView === 'final') return 'final';
        if (prevView && prevView !== 'latest' && uniqueChildren.some(c => c.key === prevView)) {
          return prevView;
        }
        const latestInternal = uniqueChildren.find(c => !c.isUniversity) || uniqueChildren[0];
        return latestInternal ? latestInternal.key : '';
      });
      setLoadingConsolidation(false);
    };

    // Fallback: build consolidation children straight from `marks` docs so mark
    // entries stay visible even when co_attainment was never written for them
    // (legacy saves, QP-ID exam slots). Groups by display exam name.
    const scanMarksForConsolidation = async () => {
      const out = [];
      try {
        const snap = await getDocs(collection(db, 'marks'));
        const groups = {};
        snap.forEach(d => {
          const docMeta = extractMarksDocMeta(d);
          if (!matchesMarksSelection(docMeta, { programme, department, batch, academicYear, semester, subject: extraSubject, section })) return;
          const data = d.data() || {};
          const students = data.students || {};
          const regs = Object.keys(students).filter(k => !k.startsWith('_'));
          if (regs.length === 0) return;
          const rawExam = docMeta.exam || '';
          const rawName = docMeta.examName || '';
          const looksLikeKey = (s) => { const t = String(s || '').trim(); return !!t && (t.startsWith('-') || (/^[A-Za-z0-9_-]{16,}$/.test(t) && !t.includes(' '))); };
          let display = '';
          if (rawName && !looksLikeKey(rawName)) display = rawName;
          else if (rawExam && !looksLikeKey(rawExam)) display = rawExam;
          if (rawExam && ciaConfigs[rawExam]?.examName) display = ciaConfigs[rawExam].examName;
          if (!display) display = (!looksLikeKey(rawName) && rawName) ? rawName : d.id;
          const g = groups[display] || (groups[display] = { students: {}, weightage: null, meta: null, examRaw: rawExam, nameRaw: rawName });
          Object.entries(students).forEach(([reg, s]) => {
            if (reg.startsWith('_')) return;
            const { total } = extractStudentMarkTotal(s);
            const prev = g.students[reg];
            if (!prev || total > (extractStudentMarkTotal(prev).total || 0)) g.students[reg] = s;
          });
          const w = data.qpaper_meta?.co_weightage;
          if (w && typeof w === 'object' && !g.weightage) {
            const clean = {};
            Object.entries(w).forEach(([k, v]) => { if (/^CO\d+/i.test(k) && Number(v) > 0) clean[k.trim().toUpperCase()] = Number(v); });
            if (Object.keys(clean).length) g.weightage = clean;
          }
          if (!g.meta) g.meta = data._meta || {};
        });
        // Ground truth for CO max: the actual Question Paper in generated_qps
        // (parts × marks_per_question grouped by CO, Either/Or-aware — same math
        // MarkEntry uses on save). Observed student maxima are NOT paper max.
        const targetCode = parseSubjectCodeKey(extraSubject);
        const batchYear = yearStartOf(batch);
        let qpList = [];
        const targetedQpDocIds = [];
        if (department && academicYear && targetCode) {
          const cleanDept = sanitizeKey(department);
          if (section) targetedQpDocIds.push(`${cleanDept}_${academicYear}_${targetCode}_${sanitizeKey(section)}`);
          targetedQpDocIds.push(`${cleanDept}_${academicYear}_${targetCode}`);
        }

        for (const qpDocId of targetedQpDocIds) {
          try {
            const qDoc = await getDoc(doc(db, 'generated_qps', qpDocId));
            if (qDoc.exists()) {
              const dd = qDoc.data() || {};
              const isFlat = dd.subject || dd.subject_code || dd.parts || dd.assignment_config || dd.qpaper_name;
              if (isFlat) { qpList.push({ ...dd, _fieldId: qDoc.id }); }
              else {
                Object.entries(dd).forEach(([fk, summary]) => {
                  if (summary && typeof summary === 'object' && (summary.subject || summary.batch)) {
                    qpList.push({ ...summary, _fieldId: fk, _parentId: qDoc.id });
                  }
                });
              }
            }
          } catch (_) {}
        }

        if (qpList.length === 0) {
          try {
            const qpSnap = await getDocs(collection(db, 'generated_qps'));
            qpSnap.forEach(docSnap => {
              const dd = docSnap.data() || {};
              const isFlat = dd.subject || dd.subject_code || dd.parts || dd.assignment_config || dd.qpaper_name;
              if (isFlat) { qpList.push({ ...dd, _fieldId: docSnap.id }); return; }
              Object.entries(dd).forEach(([fk, summary]) => {
                if (summary && typeof summary === 'object' && (summary.subject || summary.batch)) {
                  qpList.push({ ...summary, _fieldId: fk, _parentId: docSnap.id });
                }
              });
            });
          } catch (e) { console.warn('QP list fetch failed:', e); }
        }
        // JSON-string subjects ({"code":"BM3591",...}) must resolve via getQpSubjectCode —
        // plain parseSubjectCodeKey returns '' for them and every QP gets skipped.
        const codeOfQp = (qp) => getQpSubjectCode(qp) || parseSubjectCodeKey(qp.course || qp.subject_code || qp.courseCode);
        // Exam-name compare ignoring "(Set 1)" / regulation tags: "IA 1 (Set 1)" → "ia1".
        const normExamKey = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '').replace(/set[0-9a-z]+$/, '');
        const deriveCoMaxFromQp = (qp) => {
          const derived = {};
          const bump = (co, marks) => {
            const c = String(co || '').trim().toUpperCase();
            if (/^CO\d+/i.test(c) && marks > 0) derived[c] = (derived[c] || 0) + marks;
          };
          (Array.isArray(qp.parts) ? qp.parts : []).forEach(part => {
            if (!part || typeof part !== 'object') return;
            const marks = Number(part.marks_per_question || 0);
            if (!(marks > 0)) return;
            const qGroups = {};
            (Array.isArray(part.questions) ? part.questions : []).forEach(q => {
              if (!q || typeof q !== 'object') return;
              const base = String(q.qno ?? '').replace(/\(?[ab]\)?$/i, '').trim();
              if (!qGroups[base]) qGroups[base] = new Set();
              String(q.co || q.CO || '').split(',').forEach(c => { if (c.trim()) qGroups[base].add(c.trim().toUpperCase()); });
            });
            Object.values(qGroups).forEach(set => {
              if (set.size === 0) return;
              const share = marks / set.size;
              set.forEach(co => bump(co, share));
            });
          });
          (Array.isArray(qp.assignment_config) ? qp.assignment_config : []).forEach(q => {
            if (!q || typeof q !== 'object') return;
            (Array.isArray(q.mappings) ? q.mappings : []).forEach(m => bump(m?.co, parseInt(m?.marks, 10) || 0));
          });
          if (Array.isArray(qp.rubrics) && qp.rubrics.length > 0) {
            const rubricsSum = qp.rubrics.reduce((s, r) => s + (Number(r?.maxMarks) || 0), 0);
            if (qp.practical_eval_mode === 'per_student_q' && Array.isArray(qp.assignment_config) && qp.assignment_config.length > 0 && rubricsSum > 0) {
              Object.keys(derived).forEach(k => delete derived[k]);
              qp.assignment_config.forEach(q => {
                const valid = (q?.mappings || []).filter(m => m?.co && /^CO\d+/i.test(String(m.co).trim()));
                const totalW = valid.reduce((s, m) => s + (parseInt(m?.marks, 10) || 0), 0);
                valid.forEach(m => {
                  const coKey = String(m.co).trim().toUpperCase();
                  const share = totalW > 0 ? Math.round(rubricsSum * ((parseInt(m?.marks, 10) || 0) / totalW)) : Math.round(rubricsSum / valid.length);
                  derived[coKey] = Math.max(derived[coKey] || 0, share);
                });
              });
            } else {
              const rawSum = Object.values(derived).reduce((s, v) => s + v, 0);
              if (rubricsSum > 0 && rawSum > rubricsSum) {
                const entries = Object.entries(derived).map(([co, val]) => {
                  const exact = (val * rubricsSum) / rawSum;
                  const floored = Math.floor(exact);
                  return { co, floored, rem: exact - floored };
                });
                let remaining = rubricsSum - entries.reduce((s, e) => s + e.floored, 0);
                entries.sort((a, b) => b.rem - a.rem);
                entries.forEach((e, idx) => {
                  derived[e.co] = e.floored + (idx < remaining ? 1 : 0);
                });
              }
            }
          }
          Object.keys(derived).forEach(co => {
            derived[co] = Math.round(derived[co]);
          });
          return derived;
        };
        Object.entries(groups).forEach(([display, g]) => {
          const regs = Object.keys(g.students);
          if (!regs.length) return;
          // co_max_marks priority: actual QP > saved weightage > observed maxima.
          let coMax = {};
          let matchedBestQp = null;
          if (targetCode) {
            const dispKey = normExamKey(display);
            const examRawNorm = String(g.examRaw || '').trim();
            const nameRawNorm = String(g.nameRaw || '').trim();
            const rawNameKey = normExamKey(g.nameRaw);
            let bestQp = null, bestSum = -1;
            qpList.forEach(qp => {
              if (codeOfQp(qp) !== targetCode) return;
              if (qp.batch && batchYear && yearStartOf(qp.batch) && yearStartOf(qp.batch) !== batchYear) return;
              const ids = [qp._fieldId, qp.id, qp.qpaper_name, qp.qpaperName].filter(Boolean).map(String);
              const names = [qp.exam_name, qp.examName, qp.exam, qp.qpaper_name, qp.qpaperName].filter(Boolean).map((v) => normExamKey(v));
              const hit = ids.some((v) => v === examRawNorm || v === nameRawNorm) ||
                (dispKey && names.some((v) => v === dispKey)) ||
                (rawNameKey && names.some((v) => v === rawNameKey));
              if (!hit) return;
              const d = deriveCoMaxFromQp(qp);
              const sum = Object.values(d).reduce((a, b) => a + b, 0);
              if (sum > bestSum) { bestSum = sum; bestQp = qp; }
            });
            matchedBestQp = bestQp;
            if (bestQp && bestSum > 0) coMax = deriveCoMaxFromQp(bestQp);
          }
          if (Object.keys(coMax).length === 0) coMax = g.weightage || {};
          if (Object.keys(coMax).length === 0) {
            coMax = {};
            regs.forEach(reg => {
              const s = g.students[reg] || {};
              Object.keys(s).forEach(k => {
                if (/^CO\d+/i.test(k)) {
                  const v = Number(s[k]);
                  if (!isNaN(v)) coMax[k.trim().toUpperCase()] = Math.max(coMax[k.trim().toUpperCase()] || 0, v);
                }
              });
            });
          }
          ['CO1', 'CO2', 'CO3', 'CO4', 'CO5'].forEach(co => { if (!(co in coMax)) coMax[co] = 0; });
          const m = g.meta || {};
          const isUniversity = !!(
            m.is_university ||
            (m.qpaper_name && ciaConfigs[m.qpaper_name] && (ciaConfigs[m.qpaper_name].is_university || ciaConfigs[m.qpaper_name].isUniversity)) ||
            (m.exam && ciaConfigs[m.exam] && (ciaConfigs[m.exam].is_university || ciaConfigs[m.exam].isUniversity)) ||
            String(m.exam || '').toLowerCase().includes('uni') ||
            String(m.qpaper_name || '').toLowerCase().includes('uni')
          );
          const isIndirect = !!(
            m.isIndirectAssessment ||
            m.is_indirect ||
            m.isIndirect ||
            (m.qpaper_name && (ciaConfigs[m.qpaper_name]?.isIndirectAssessment || ciaConfigs[m.qpaper_name]?.isIndirect)) ||
            (m.exam && (ciaConfigs[m.exam]?.isIndirectAssessment || ciaConfigs[m.exam]?.isIndirect)) ||
            (m.exam_name && (ciaConfigs[m.exam_name]?.isIndirectAssessment || ciaConfigs[m.exam_name]?.isIndirect)) ||
            /indirect|survey|exit|ces/i.test(String(display || m.exam || m.exam_name || '')) ||
            Object.values(ciaConfigs || {}).some(cfg => 
              (cfg?.isIndirectAssessment || cfg?.isIndirect) && (
                cfg?.examName === m.exam ||
                cfg?.examName === m.exam_name ||
                cfg?.examName === display ||
                (cfg?.examName && String(display || m.exam || '').toLowerCase().includes(String(cfg.examName).toLowerCase()))
              )
            )
          );

          if (isIndirect) {
            ['CO1', 'CO2', 'CO3', 'CO4', 'CO5'].forEach(co => { coMax[co] = 3; });
          }
          out.push({
            key: `marks_${sanitizeKey(display)}`,
            data: {
              _meta: {
                ...m,
                exam: display,
                exam_name: display,
                practical_eval_mode: m.practical_eval_mode || matchedBestQp?.practical_eval_mode || null,
                _bestQpConfig: matchedBestQp ? {
                  assignment_config: matchedBestQp.assignment_config,
                  rubrics: matchedBestQp.rubrics,
                  practical_eval_mode: matchedBestQp.practical_eval_mode
                } : null
              },
              students: g.students,
              co_max_marks: coMax
            },
            isUniversity, isIndirect, label: display,
          });
        });
      } catch (e) {
        console.warn('Consolidation marks fallback scan failed:', e);
      }
      return out;
    };

    // Pre-fetch marks documents for this subject to enrich consolidation children (Grade, GPA, Overall mark)
    getDocs(collection(db, 'marks')).then(snap => {
      const marksCache = {};
      snap.forEach(d => {
        const docMeta = extractMarksDocMeta(d);
        if (!matchesMarksSelection(docMeta, { programme, department, batch, academicYear, semester, subject: extraSubject, section })) return;
        const dData = d.data() || {};
        const rawExam = docMeta.exam || '';
        const rawName = docMeta.examName || '';
        if (rawExam) marksCache[String(rawExam).toLowerCase().replace(/[^a-z0-9]/g, '')] = dData;
        if (rawName) marksCache[String(rawName).toLowerCase().replace(/[^a-z0-9]/g, '')] = dData;
        marksCache[String(d.id).toLowerCase().replace(/[^a-z0-9]/g, '')] = dData;
      });
      marksCacheRef.current = marksCache;
      buildChildren();
    }).catch(e => {
      console.warn("Could not pre-fetch marks cache:", e);
    });

    // Listen to root doc (legacy format) & exams subcollection across raw and display batch doc IDs
    const unsubs = [];
    candidateCoIds.forEach(docId => {
      unsubs.push(onSnapshot(doc(db, 'co_attainment', docId), (snapshot) => {
        rootDataById[docId] = snapshot.data();
        buildChildren();
      }, (error) => {
        console.error("Consolidation root doc fetch error:", error);
      }));

      unsubs.push(onSnapshot(collection(db, 'co_attainment', docId, 'exams'), (snap) => {
        examDocsById[docId] = snap.docs;
        buildChildren();
      }, (error) => {
        console.error("Consolidation exams fetch error:", error);
      }));
    });

    return () => {
      unsubs.forEach(u => u());
    };
  }, [module, programme, department, batch, academicYear, semester, extraSubject, students, ciaConfigs, section]);

  // Fetch mapping_summary for final attainment computation (Cutoff, Thresholds, and Splits)
  useEffect(() => {
    let cancelled = false;
    let unsubListener = null;

    const fetchMappingData = async () => {
      if (!((module === 'consolidation' || module === 'log-report') && programme && batch && department && academicYear && semester && extraSubject)) {
        setMappingCutoff("");
        setMappingThresholds([]);
        return;
      }

      const progKey = formatProgrammeKey(programme);
      const reg = batch ? getRegulationForBatch(progKey, batch) : '';
      const subCode = extraSubject ? String(extraSubject).split(' - ')[0].trim() : '';
      const semNum = deriveSemesterNumber(semester);

      const regVariants = Array.from(new Set([
        reg,
        'AU - ' + reg,
        'AU - R2021',
        'AU - R2025',
        'R2021',
        'R2025',
        '2021',
        '2025'
      ].filter(Boolean)));

      const semVariants = Array.from(new Set([
        semester,
        semNum ? String(semNum) : null,
        semNum ? `${semNum}th Semester` : null
      ].filter(Boolean)));

      const secVariants = Array.from(new Set([
        section ? sanitizeKey(section) : null,
        section,
        ''
      ].filter(v => v !== null && v !== undefined)));

      const subVariants = Array.from(new Set([
        subCode,
        extraSubject
      ].filter(Boolean)));

      // Generate ordered candidate doc IDs
      const candidateDocIds = [];
      for (const sec of secVariants) {
        const secSuffix = sec ? `_${sanitizeKey(sec)}` : '';
        for (const sub of subVariants) {
          const sKey = sanitizeKey(sub);
          for (const r of regVariants) {
            const rKey = sanitizeKey(r);
            for (const sem of semVariants) {
              const semKey = sanitizeKey(sem);
              candidateDocIds.push(`${sanitizeKey(batch)}_${progKey}_${rKey}_${sKey}_${sanitizeKey(academicYear)}_${semKey}${secSuffix}`);
              candidateDocIds.push(`${sanitizeKey(batch)}_${progKey}_${rKey}_${sKey}_${sanitizeKey(academicYear)}${secSuffix}`);
            }
          }
        }
      }

      const uniqueCandidates = Array.from(new Set(candidateDocIds));

      const applyMapping = (data, docId) => {
        if (!data) return false;
        const hasThresholds = Array.isArray(data.thresholds) && data.thresholds.length > 0;
        const hasCutoff = data.cutoff !== undefined && data.cutoff !== "" && data.cutoff !== null;
        if (!hasThresholds && !hasCutoff && !data.summary) return false;

        if (data.percentageSplit) {
          setMappingPercentageSplit({ internal: Number(data.percentageSplit.internal || 100), university: Number(data.percentageSplit.university || 0) });
        } else {
          setMappingPercentageSplit({ internal: 100, university: 0 });
        }
        if (data.directIndirectSplit) {
          setMappingDirectIndirectSplit({ direct: Number(data.directIndirectSplit.direct || 100), indirect: Number(data.directIndirectSplit.indirect || 0) });
        } else {
          setMappingDirectIndirectSplit({ direct: 100, indirect: 0 });
        }
        setMappingCutoff(hasCutoff ? Number(data.cutoff) : 50);
        setMappingThresholds(hasThresholds ? data.thresholds : [
          { min: 71, max: 100, level: 3 },
          { min: 61, max: 70, level: 2 },
          { min: 51, max: 60, level: 1 },
          { min: 0, max: 50, level: 0 }
        ]);

        if (docId) {
          try {
            unsubListener = onSnapshot(doc(db, 'mapping_summary', docId), (snap) => {
              if (cancelled || !snap.exists()) return;
              const live = snap.data();
              if (live.cutoff !== undefined && live.cutoff !== "") setMappingCutoff(Number(live.cutoff));
              if (Array.isArray(live.thresholds) && live.thresholds.length > 0) setMappingThresholds(live.thresholds);
              if (live.percentageSplit) setMappingPercentageSplit({ internal: Number(live.percentageSplit.internal || 100), university: Number(live.percentageSplit.university || 0) });
              if (live.directIndirectSplit) setMappingDirectIndirectSplit({ direct: Number(live.directIndirectSplit.direct || 100), indirect: Number(live.directIndirectSplit.indirect || 0) });
            });
          } catch {}
        }
        return true;
      };

      try {
        // 1. Probe direct candidate IDs
        for (const cId of uniqueCandidates) {
          const snap = await getDoc(doc(db, 'mapping_summary', cId));
          if (snap.exists()) {
            if (applyMapping(snap.data(), cId)) return;
          }
        }

        // 2. Fallback: Scan collection for this subject code/name and regulation
        const allSnap = await getDocs(collection(db, 'mapping_summary'));
        if (!allSnap.empty) {
          const normSub = normClean(subCode);
          const normAy = normClean(academicYear);
          const normSec = normClean(section);
          const normBatch = normClean(batch);
          const normReg = normClean(reg);

          let bestDoc = null;
          let bestDocId = null;
          let bestScore = -1;

          allSnap.forEach(d => {
            const data = d.data();
            if (!data) return;
            const hasThresholds = Array.isArray(data.thresholds) && data.thresholds.length > 0;
            const hasCutoff = data.cutoff !== undefined && data.cutoff !== "" && data.cutoff !== null;
            if (!hasThresholds && !hasCutoff && !data.summary) return;

            const idNorm = normClean(d.id);
            if (!idNorm.includes(normSub)) return; // Must match subject code

            let score = 10;
            if (normAy && idNorm.includes(normAy)) score += 30;
            if (normSec && idNorm.includes(normSec)) score += 20;
            if (normBatch && idNorm.includes(normBatch)) score += 15;
            if (normReg && isRegMatch(idNorm, normReg)) score += 10;
            if (hasCutoff) score += 5;
            if (hasThresholds) score += 5;

            if (score > bestScore) {
              bestScore = score;
              bestDoc = data;
              bestDocId = d.id;
            }
          });

          if (bestDoc && applyMapping(bestDoc, bestDocId)) {
            return;
          }
        }

        if (!cancelled) {
          setMappingPercentageSplit({ internal: 100, university: 0 });
          setMappingCutoff("");
          setMappingThresholds([]);
        }
      } catch (err) {
        console.error('Failed to fetch mapping data:', err);
        if (!cancelled) {
          setMappingPercentageSplit({ internal: 100, university: 0 });
          setMappingCutoff("");
          setMappingThresholds([]);
        }
      }
    };

    fetchMappingData();
    return () => {
      cancelled = true;
      if (unsubListener) unsubListener();
    };
  }, [module, programme, batch, department, academicYear, semester, extraSubject, section, getRegulationForBatch]);

  // Compute consolidationData synchronously when user changes the selected view or children or mapping split
  const consolidationData = useMemo(() => {
    if (!consolidationChildren || consolidationChildren.length === 0) return null;

    const view = consolidationView;
    if (view === 'latest' || view === undefined || !view) {
      const chosen = consolidationChildren.find(c => !c.isUniversity) || consolidationChildren[0];
      return chosen ? { studentTotals: chosen.data.students || {}, maxMarks: chosen.data.co_max_marks || {} } : null;
    }

    if (view === 'overall') {
      // Aggregate across internal children only: direct cumulative sum per CO across internal exams
      const all = consolidationChildren.filter(c => !c.isUniversity);
      // If there are no internal children, fall back to all children
      if (all.length === 0) all.push(...consolidationChildren);
      const studentAcc = {};

      all.forEach(child => {
        const studs = child.data.students || {};
        const childCoMax = child.data.co_max_marks || {};
        Object.entries(studs).forEach(([reg, sdata]) => {
          studentAcc[reg] = studentAcc[reg] || { name: sdata.name || '' };
          Object.entries(sdata).forEach(([k, v]) => {
            if (/^CO\d+/i.test(k) && typeof v === 'number') {
              const cMax = Number(childCoMax[k] || childCoMax[k.toUpperCase()] || 0);
              const clampedV = (cMax > 0 && v > cMax) ? cMax : v;
              studentAcc[reg][k] = (studentAcc[reg][k] || 0) + clampedV;
            }
          });
        });
      });

      // Cumulative max marks per CO
      const maxAcc = {};
      consolidationChildren.forEach(child => {
        const mm = child.data.co_max_marks || {};
        Object.entries(mm).forEach(([k, v]) => {
          maxAcc[k] = (maxAcc[k] || 0) + Number(v || 0);
        });
      });
      Object.keys(maxAcc).forEach(k => {
        let mm = maxAcc[k];
        if (mm <= 1) {
          const obsMax = Math.max(0, ...Object.values(studentAcc).map(s => Number(s[k] || 0)));
          if (obsMax > 0) {
            if (obsMax <= 20.5) mm = 20;
            else if (obsMax <= 25) mm = 25;
            else if (obsMax <= 50) mm = 50;
            else if (obsMax <= 100) mm = 100;
            else mm = Math.ceil(obsMax);
          }
        }
        maxAcc[k] = mm;
      });

      return { studentTotals: studentAcc, maxMarks: maxAcc };
    }

    if (view === 'final') {
      const internalChildren = consolidationChildren.filter(c => !c.isUniversity && !c.isIndirect);
      const uniChild = consolidationChildren.find(c => c.isUniversity);

      if (internalChildren.length === 0 && !uniChild) return null;

      const split = mappingPercentageSplit || { internal: 100, university: 0 };
      const pctI = (split.internal || 100) / 100;
      const pctU = (split.university || 0) / 100;

      // Compute direct cumulative internal marks and cumulative max marks per student
      const totalInternal = {};
      const totalIMax = {};
      const perStudentIMax = {};
      const childCount = internalChildren.length;

      if (childCount > 0) {
        internalChildren.forEach(child => {
          const childCoMax = child.data.co_max_marks || {};
          const isChildPerStudentQ = child.data?._meta?.practical_eval_mode === 'per_student_q';
          Object.entries(child.data.students || {}).forEach(([reg, sdata]) => {
            if (!totalInternal[reg]) totalInternal[reg] = { name: sdata.name || '' };
            if (!perStudentIMax[reg]) perStudentIMax[reg] = {};
            Object.entries(sdata).forEach(([k, v]) => {
              if (/^CO\d+/i.test(k) && typeof v === 'number') {
                const cMax = Number(sdata._coMax?.[k] || sdata._coMax?.[k.toUpperCase()] || childCoMax[k] || childCoMax[k.toUpperCase()] || 0);
                const clampedV = (cMax > 0 && v > cMax) ? cMax : v;
                totalInternal[reg][k] = (totalInternal[reg][k] || 0) + clampedV;
                if (isChildPerStudentQ) {
                  perStudentIMax[reg][k] = (perStudentIMax[reg][k] || 0) + cMax;
                }
              }
            });
            if (isChildPerStudentQ && sdata.absent) {
              Object.entries(childCoMax).forEach(([k, v]) => {
                if (/^CO\d+/i.test(k)) {
                  perStudentIMax[reg][k] = (perStudentIMax[reg][k] || 0) + (Number(v) || 0);
                }
              });
            }
          });
          Object.entries(child.data.co_max_marks || {}).forEach(([k, v]) => {
            if (!isChildPerStudentQ) {
              totalIMax[k] = (totalIMax[k] || 0) + Number(v || 0);
            }
          });
        });
      }

      const studentRegs = new Set([
        ...Object.keys(totalInternal),
        ...Object.keys(uniChild?.data.students || {})
      ]);
      const result = {};
      const uMax = uniChild?.data.co_max_marks || {};

      studentRegs.forEach(reg => {
        const iData = totalInternal[reg] || {};
        const uData = uniChild?.data.students?.[reg] || {};
        const entry = { name: iData.name || uData.name || '' };

        const coKeys = Array.from(new Set([
          ...Object.keys(iData).filter(k => /^CO\d+/i.test(k)),
          ...Object.keys(uData).filter(k => /^CO\d+/i.test(k))
        ]));

        coKeys.forEach(k => {
          const iv = Number(iData[k] || 0);
          const uv = Number(uData[k] || 0);

          let im = Number(totalIMax[k] || 0) + Number(perStudentIMax[reg]?.[k] || 0);
          let um = Number(uMax[k] || 0);

          // Safeguard: if im is missing, 0, or <= 1, or student mark exceeds im, derive true max marks
          const observedIMax = Math.max(0, ...Object.values(totalInternal).map(s => Number(s[k] || 0)));
          if (im <= 1 || (observedIMax > 0 && im < observedIMax)) {
            if (observedIMax <= 20.5) im = 20;
            else if (observedIMax <= 25) im = 25;
            else if (observedIMax <= 50) im = 50;
            else if (observedIMax <= 100) im = 100;
            else im = Math.ceil(observedIMax);
          }

          const observedUMax = Math.max(0, ...Object.values(uniChild?.data.students || {}).map(s => Number(s[k] || 0)));
          if (um <= 1 || (observedUMax > 0 && um < observedUMax)) {
            if (observedUMax <= 50) um = 50;
            else if (observedUMax <= 100) um = 100;
            else um = Math.ceil(observedUMax);
          }

          // Direct division: (Total Scored / Total Max Marks) * 100 without premature rounding distortion
          const iv_pct = im > 0 ? (iv / im) * 100 : 0;
          const uv_pct = um > 0 ? (uv / um) * 100 : 0;

          const finalPct = Math.round((iv_pct * pctI) + (uv_pct * pctU));
          entry[k] = Math.min(100, Math.max(0, finalPct));
        });
        result[reg] = entry;
      });

      const maxMarks = {};
      const allCoKeys = Array.from(new Set([
        ...Object.keys(totalIMax),
        ...internalChildren.flatMap(c => Object.keys(c.data?.co_max_marks || {})),
        ...Object.keys(uMax)
      ]));
      allCoKeys.forEach(k => { maxMarks[k] = 100; });

      return { studentTotals: result, maxMarks };
    }

    // view is examKey
    const pick = consolidationChildren.find(c => c.key === view);
    if (pick) return { studentTotals: pick.data.students || {}, maxMarks: pick.data.co_max_marks || {}, isPerStudentQ: pick.data?._meta?.practical_eval_mode === 'per_student_q' };

    // Fallback: pick first internal or first child
    const fallback = consolidationChildren.find(c => !c.isUniversity) || consolidationChildren[0];
    if (fallback) return { studentTotals: fallback.data.students || {}, maxMarks: fallback.data.co_max_marks || {}, isPerStudentQ: fallback.data?._meta?.practical_eval_mode === 'per_student_q' };

    return null;
  }, [consolidationChildren, consolidationView, mappingPercentageSplit, mappingDirectIndirectSplit]);

  const attainmentSummary = useMemo(() => {
    if (!consolidationData || !mappingCutoff || !mappingThresholds.length) return null;

    const coKeys = Object.keys(consolidationData.maxMarks || {}).sort((a, b) => {
      const na = Number(a.replace(/[^0-9]/g, '')) || 0;
      const nb = Number(b.replace(/[^0-9]/g, '')) || 0;
      return na - nb;
    });
    const stats = {};

    coKeys.forEach(co => {
      let countGreaterEqual = 0;
      let countLess = 0;
      const allStudents = Object.values(consolidationData.studentTotals);
      const studentTotals = consolidationData.isPerStudentQ
        ? allStudents.filter(s => s[co] !== undefined && s[co] !== null)
        : allStudents;
      const totalStudents = studentTotals.length;

      studentTotals.forEach(s => {
        const mark = s[co] || 0;
        const maxMark = Number(s._coMax?.[co] || consolidationData.maxMarks[co] || 100);
        const markPct = maxMark > 0 ? (mark / maxMark) * 100 : 0;

        if (markPct >= Number(mappingCutoff)) {
          countGreaterEqual++;
        } else {
          countLess++;
        }
      });

      const percentage = totalStudents > 0 ? (countGreaterEqual / totalStudents) * 100 : 0;

      // Find threshold level
      let attainmentLevel = 0;
      const threshold = mappingThresholds.find(t => percentage >= t.min && percentage <= t.max);
      if (threshold) {
        attainmentLevel = threshold.level;
      }

      stats[co] = {
        countGreaterEqual,
        countLess,
        percentage: percentage.toFixed(2),
        attainmentLevel
      };
    });

    return stats;
  }, [consolidationData, mappingCutoff, mappingThresholds]);

  const finalOverallAttainment = useMemo(() => {
    if (!attainmentSummary || !mappingDirectIndirectSplit || consolidationView !== 'final') return null;

    const indirectChildren = consolidationChildren.filter(c => c.isIndirect);
    if (indirectChildren.length === 0) return null;

    const stats = {};
    const coKeys = Object.keys(attainmentSummary).sort((a, b) => {
      const na = Number(a.replace(/[^0-9]/g, '')) || 0;
      const nb = Number(b.replace(/[^0-9]/g, '')) || 0;
      return na - nb;
    });

    const diSplit = mappingDirectIndirectSplit || { direct: 100, indirect: 0 };
    const pctDirectTotal = (diSplit.direct || 100) / 100;
    const pctIndirectTotal = (diSplit.indirect || 0) / 100;

    coKeys.forEach(co => {
      // Direct Attainment Level (from summary)
      const directLevel = attainmentSummary[co]?.attainmentLevel || 0;

      // Indirect Attainment Mean: Deduplicate per student so each candidate is counted exactly once
      const studentIndirectScores = {};

      indirectChildren.forEach(child => {
        const studs = child.data.students || {};
        const maxMarksMap = child.data.co_max_marks || {};
        const mm = Number(maxMarksMap[co] || 3);

        Object.entries(studs).forEach(([regKey, s]) => {
          if (s?.absent) return;
          const rawVal = s?.[co] ?? s?.[co.toLowerCase()] ?? s?.[co.toUpperCase()];
          if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
            const raw = Number(rawVal);
            if (!isNaN(raw)) {
              const normalized = mm > 0 ? Math.min(3, (raw / mm) * 3) : Math.min(3, raw);
              // If student exists in multiple indirect snapshots, take the highest/latest score
              if (studentIndirectScores[regKey] === undefined || normalized > studentIndirectScores[regKey]) {
                studentIndirectScores[regKey] = normalized;
              }
            }
          }
        });
      });

      const indirectScores = Object.values(studentIndirectScores);
      const indirectMean = indirectScores.length > 0 
        ? (indirectScores.reduce((sum, v) => sum + v, 0) / indirectScores.length) 
        : 0;

      // Result = (DirectLevel * %Direct) + (IndirectMean * %Indirect)
      const finalLevel = (directLevel * pctDirectTotal) + (indirectMean * pctIndirectTotal);

      stats[co] = {
        directLevel,
        indirectMean: indirectMean.toFixed(2),
        finalLevel: finalLevel.toFixed(2),
        directPct: diSplit.direct,
        indirectPct: diSplit.indirect
      };
    });

    return stats;
  }, [attainmentSummary, mappingDirectIndirectSplit, consolidationChildren, consolidationView]);

  const selectedConsolidationChild = useMemo(() => {
    if (!consolidationChildren || !consolidationChildren.length) return null;
    return consolidationChildren.find(c => c.key === consolidationView) || null;
  }, [consolidationChildren, consolidationView]);

  const isEseOverall = useMemo(() => {
    if (!selectedConsolidationChild || consolidationView === 'final' || consolidationView === 'overall') return false;

    const isUni = !!(
      selectedConsolidationChild.isUniversity ||
      selectedConsolidationChild.data?._meta?.is_university ||
      selectedConsolidationChild.data?._meta?.isUniversity ||
      String(selectedConsolidationChild.label || '').toLowerCase().includes('end sem') ||
      String(selectedConsolidationChild.label || '').toLowerCase().includes('ese') ||
      String(selectedConsolidationChild.key || '').toLowerCase().includes('ese') ||
      String(selectedConsolidationChild.data?._meta?.exam || '').toLowerCase().includes('end sem') ||
      String(selectedConsolidationChild.data?._meta?.exam || '').toLowerCase().includes('ese')
    );
    if (!isUni) return false;

    const entryMode = selectedConsolidationChild.data?._meta?.entry_mode || selectedConsolidationChild.data?._meta?.mark_type;
    if (entryMode === 'CO Wise') return false;
    if (entryMode === 'Overall') return true;

    // Check student records
    const studs = selectedConsolidationChild.data?.students || {};
    const studList = Object.values(studs);
    if (studList.length > 0) {
      const hasOverallFields = studList.some(s => s && (
        (s.grade !== undefined && s.grade !== null && s.grade !== '') ||
        (s.gradePoint !== undefined && s.gradePoint !== null && s.gradePoint !== '') ||
        (s.gpa !== undefined && s.gpa !== null && s.gpa !== '') ||
        (s.overall !== undefined && s.overall !== null && s.overall !== '')
      ));
      if (hasOverallFields) return true;

      const maxMarks = selectedConsolidationChild.data?.co_max_marks || {};
      const coVals = Object.keys(maxMarks).filter(k => /^CO\d+/i.test(k)).map(k => Number(maxMarks[k]));
      if (coVals.length > 0 && coVals.every(v => v === 3)) return true;
    }

    return false;
  }, [selectedConsolidationChild, consolidationView]);

  const selectedInternalAssessment = useMemo(() => {
    if (module !== "consolidation") return null;
    if (!selectedConsolidationChild) return null;
    if (consolidationView === "final") return null;
    if (selectedConsolidationChild.isUniversity) return null;
    if (selectedConsolidationChild.isIndirect) return null;
    return selectedConsolidationChild;
  }, [module, selectedConsolidationChild, consolidationView]);

  const selectedInternalAssessmentDate = useMemo(() => {
    const rawDate = selectedInternalAssessment?.data?._meta?.updated_at || selectedInternalAssessment?.data?._meta?.saved_at;
    if (!rawDate) return "";
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-GB");
  }, [selectedInternalAssessment]);

  const consolidationCoKeys = useMemo(() => {
    if (configuredCoKeys.length > 0) return configuredCoKeys;
    if (consolidationData?.maxMarks) {
      return Object.keys(consolidationData.maxMarks)
        .filter(k => /^CO\d+/i.test(k))
        .sort((a, b) => {
          const na = Number(a.replace(/[^0-9]/g, '')) || 0;
          const nb = Number(b.replace(/[^0-9]/g, '')) || 0;
          return na - nb;
        });
    }
    return [];
  }, [configuredCoKeys, consolidationData]);

  const indirectCoAverages = useMemo(() => {
    if (isEseOverall) return null;
    const isIndirectView = !!selectedConsolidationChild?.isIndirect;
    if (!isIndirectView || !consolidationData?.studentTotals) return null;

    const coKeys = consolidationCoKeys.length > 0 ? consolidationCoKeys : Object.keys(consolidationData.studentTotals?.[Object.keys(consolidationData.studentTotals)[0]] || {}).filter(k => /^CO\d+/i.test(k));
    const regs = students?.length
      ? students.map(s => s.reg)
      : Object.keys(consolidationData.studentTotals || {});
    const totalStudents = regs.length;

    const averages = {};
    coKeys.forEach(co => {
      const sum = regs.reduce((acc, reg) => {
        const val = Number(consolidationData.studentTotals?.[reg]?.[co] || 0);
        return acc + val;
      }, 0);
      averages[co] = totalStudents > 0 ? (sum / totalStudents) : 0;
    });

    return { totalStudents, averages };
  }, [selectedConsolidationChild, consolidationData, students, consolidationCoKeys, isEseOverall]);

  const logAnalysisResults = useMemo(() => {
    if (!consolidationData || !students.length) return null;

    const cutoff = Number(mappingCutoff) || 50;
    const totalStudents = students.length;

    let coKeys = Object.keys(consolidationData.maxMarks || {}).filter(k => /^CO\d+/i.test(k));

    // Fallback if maxMarks is empty: check first student for CO keys to avoid marking everyone as absent
    if (coKeys.length === 0 && Object.keys(consolidationData.studentTotals).length > 0) {
      const firstReg = Object.keys(consolidationData.studentTotals)[0];
      coKeys = Object.keys(consolidationData.studentTotals[firstReg]).filter(k => /^CO\d+/i.test(k));
    }

    const totalMaxMarks = coKeys.reduce((sum, co) => sum + (Number(consolidationData.maxMarks[co]) || 0), 0);

    let presentCount = 0;
    let absentCount = 0;
    let passedCount = 0;
    let failedCount = 0;

    const ranges = {
      r0_24: { count: 0, regs: [] },
      r25_49: { count: 0, regs: [] },
      r50_59: { count: 0, regs: [] },
      r60_74: { count: 0, regs: [] },
      r75_90: { count: 0, regs: [] },
      r91_100: { count: 0, regs: [] }
    };
    const absenteesList = [];

    students.forEach(s => {
      const sdata = consolidationData.studentTotals[s.reg];
      const isPresent = sdata && coKeys.some(k => typeof sdata[k] === 'number');

      if (!isPresent) {
        absentCount++;
        absenteesList.push({ reg: s.reg, name: s.name });
      } else {
        presentCount++;
        const studentTotalMarks = coKeys.reduce((sum, co) => sum + (Number(sdata[co]) || 0), 0);
        const percentage = totalMaxMarks > 0 ? (studentTotalMarks / totalMaxMarks) * 100 : 0;

        if (percentage >= cutoff) {
          passedCount++;
        } else {
          failedCount++;
        }

        // Categorize into ranges
        if (percentage < 25) { ranges.r0_24.count++; ranges.r0_24.regs.push(s.reg); }
        else if (percentage < 50) { ranges.r25_49.count++; ranges.r25_49.regs.push(s.reg); }
        else if (percentage < 60) { ranges.r50_59.count++; ranges.r50_59.regs.push(s.reg); }
        else if (percentage < 75) { ranges.r60_74.count++; ranges.r60_74.regs.push(s.reg); }
        else if (percentage <= 90) { ranges.r75_90.count++; ranges.r75_90.regs.push(s.reg); }
        else { ranges.r91_100.count++; ranges.r91_100.regs.push(s.reg); }
      }
    });

    const passPercentage = totalStudents > 0 ? ((passedCount / totalStudents) * 100).toFixed(2) : "0";

    return {
      total: totalStudents,
      present: presentCount,
      absent: absentCount,
      passed: passedCount,
      failed: failedCount,
      passPercentage,
      ranges,
      absentees: absenteesList
    };
  }, [consolidationData, students, mappingCutoff]);

  // Download consolidation as CSV (Excel can open CSV)
  const downloadConsolidationCSV = () => {
    if (!consolidationData) return;

    if (isEseOverall) {
      const rows = [];
      const header = ['S.No'];
      if (showAdmNoCol) header.push('Admission Number');
      header.push('Register Number', 'Name', 'Grade', 'GPA', 'Mark');
      rows.push(header);

      const studentRegs = students && students.length ? students.map(s => s.reg) : Object.keys(consolidationData.studentTotals || {});
      const studentMap = students && students.length ? Object.fromEntries(students.map(s => [s.reg, s])) : {};

      studentRegs.forEach((reg, idx) => {
        const sdata = consolidationData.studentTotals?.[reg] || {};
        const student = studentMap[reg] || {};
        const row = [idx + 1];
        if (showAdmNoCol) row.push(student.admNo || '');
        row.push(student.regNo || student.reg || reg);
        row.push(student.name || sdata.name || '');
        row.push(sdata.grade || (sdata.absent ? 'AB' : '-'));
        row.push(sdata.gradePoint !== undefined && sdata.gradePoint !== null && sdata.gradePoint !== '' ? sdata.gradePoint : (sdata.gpa !== undefined && sdata.gpa !== null && sdata.gpa !== '' ? sdata.gpa : (sdata.absent ? '0' : '-')));
        row.push(sdata.overall !== undefined && sdata.overall !== null && sdata.overall !== '' ? sdata.overall : (sdata.total !== undefined && sdata.total !== null && sdata.total !== '' ? sdata.total : (sdata.absent ? '0' : '-')));
        rows.push(row);
      });

      const csvContent = rows.map(r => r.map(cell => {
        if (cell === null || cell === undefined) return '';
        if (typeof cell === 'string') return `"${cell.replace(/"/g, '""')}"`;
        return cell;
      }).join(',')).join('\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const filename = `ESE_Overall_${extraSubject || 'subject'}.csv`.replace(/\s+/g, '_');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }

    // Determine CO keys (sorted)
    const coKeys = Object.keys(consolidationData.maxMarks || {}).sort((a, b) => {
      const na = Number(a.replace(/[^0-9]/g, '')) || 0;
      const nb = Number(b.replace(/[^0-9]/g, '')) || 0;
      return na - nb;
    });

    const rows = [];
    // Header
    const header = ['S.No'];
    if (showAdmNoCol) header.push('Admission Number');
    header.push('Name');
    if (showRegNoCol) header.push('Register Number');
    header.push(...coKeys);
    rows.push(header);

    // Max marks row (show max per CO similar to screenshot)
    const maxMarksRow = [''];
    if (showAdmNoCol) maxMarksRow.push('');
    maxMarksRow.push('Max Marks');
    if (showRegNoCol) maxMarksRow.push('');
    maxMarksRow.push(...coKeys.map(k => consolidationData.maxMarks?.[k] ?? ''));
    rows.push(maxMarksRow);

    // Use students array order; fallback to keys from consolidationData
    const studentRegs = students && students.length ? students.map(s => s.reg) : Object.keys(consolidationData.studentTotals || {});
    const studentMap = students && students.length ? Object.fromEntries(students.map(s => [s.reg, s])) : {};

    studentRegs.forEach((reg, idx) => {
      const sdata = consolidationData.studentTotals?.[reg] || {};
      const student = studentMap[reg] || {};
      const row = [idx + 1];
      if (showAdmNoCol) row.push(student.admNo || '');
      row.push(sdata.name || '');
      if (showRegNoCol) row.push(student.regNo || '');
      coKeys.forEach(k => {
        const v = sdata[k];
        if (consolidationData?.isPerStudentQ && !sdata.absent && (v === undefined || v === null || v === '')) {
          row.push('NA');
        } else {
          row.push(v === undefined || v === null ? '' : v);
        }
      });
      rows.push(row);
    });

    // Convert to CSV
    const csvContent = rows.map(r => r.map(cell => {
      if (cell === null || cell === undefined) return '';
      if (typeof cell === 'string') {
        // escape quotes
        return `"${cell.replace(/"/g, '""')}"`;
      }
      return cell;
    }).join(',')).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const filename = `consolidation_${extraSubject || 'subject'}_${consolidationView || 'view'}.csv`.replace(/\s+/g, '_');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const downloadOverallPDF = async () => {
    if (!overallExamColumns.length || !Object.keys(overallStudentData).length) return;

    let logoDataUrl = null;
    try {
      const resp = await fetch('/logo.png');
      const blob = await resp.blob();
      logoDataUrl = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
    } catch { /* skip */ }

    // Resolve subject name from syllabus data
    let subjectName = '';
    if (syllabusData?.semesters && semester) {
      const semSubjects = syllabusData.semesters[deriveSemesterNumber(semester)] || [];
      const match = semSubjects.find(s => s.code === internalSubject);
      if (match) subjectName = match.name || '';
    }

    // Resolve faculty name(s) handling this subject
    let facultyNames = '';
    try {
      const semNum = String(deriveSemesterNumber(semester) || '');
      const deptKey = sanitizeKey(department);
      const batchKey = sanitizeKey(batch);
      const ayKey = sanitizeKey(academicYear);
      // Try direct composite key first (same format HODRoleConfig uses)
      const progKeyVariants = [formatProgrammeKey(programme), programme].filter(Boolean);
      const uniqueProgKeys = [...new Set(progKeyVariants)];
      const matchedUids = [];
      for (const pk of uniqueProgKeys) {
        const compositeKey = `${pk}_${deptKey}_${batchKey}_${ayKey}_${semNum}`;
        try {
          const snap = await getDoc(doc(db, 'subject_assignments', compositeKey));
          if (snap.exists()) {
            const data = snap.data();
            Object.keys(data).forEach(uid => {
              if (Array.isArray(data[uid]) && data[uid].includes(internalSubject)) {
                if (!matchedUids.includes(uid)) matchedUids.push(uid);
              }
            });
            if (matchedUids.length > 0) break;
          }
        } catch {}
      }
      // Fallback: scan all docs with matching dept+batch+ay+sem
      if (matchedUids.length === 0) {
        const assignSnap = await getDocs(collection(db, 'subject_assignments'));
        assignSnap.forEach(doc => {
          const idParts = doc.id.split('_');
          if (idParts.length < 5) return;
          let sem = idParts.pop();
          if (!/^\d+$/.test(sem) && idParts.length >= 5) {
            sem = idParts.pop();
          }
          const ay = idParts.pop();
          const btch = idParts.pop();
          if (btch !== batchKey || ay !== ayKey || sem !== semNum) return;
          const data = doc.data();
          Object.keys(data).forEach(uid => {
            if (Array.isArray(data[uid]) && data[uid].includes(internalSubject)) {
              if (!matchedUids.includes(uid)) matchedUids.push(uid);
            }
          });
        });
      }
      if (matchedUids.length > 0) {
        // Build a UID→name map from users collection (more reliable than individual doc reads)
        const userSnap = await getDocs(collection(db, 'users'));
        const userMap = {};
        userSnap.forEach(d => {
          const ud = d.data();
          userMap[d.id] = ud?.facultyName || ud?.displayName || ud?.studentName || ud?.name || d.id;
        });
        facultyNames = [...new Set(matchedUids.map(uid => userMap[uid] || uid))].join(', ');
      }
    } catch (e) {
      console.error("Failed to resolve faculty name:", e);
    }

    const doc = new jsPDF({ orientation: 'landscape', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginLeft = 10;
    const marginRight = 10;
    const contentWidth = pageWidth - marginLeft - marginRight;
    let yPos = 8;

    // ── Logo ──
    if (logoDataUrl) {
      try {
        const logoH = 16;
        const logoW = contentWidth;
        doc.addImage(logoDataUrl, 'PNG', marginLeft, yPos, logoW, logoH);
        yPos += logoH + 3;
      } catch { /* skip */ }
    }

    // ── Divider line ──
    doc.setDrawColor(18, 12, 122);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, yPos, pageWidth - marginRight, yPos);
    yPos += 5;

    // ── Title (centered) ──
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.setTextColor(18, 12, 122);
    const title = 'Overall Internal Marks Report';
    doc.text(title, pageWidth / 2, yPos, { align: 'center' });
    yPos += 7;

    // ── Subject line ──
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.setFont(undefined, 'bold');
    const subjectExtra = facultyNames ? ` | Faculty: ${facultyNames}` : '';
    const subjectText = `Subject: ${internalSubject}${subjectName ? ' - ' + subjectName : ''}${internalSubjectCourseType ? ' (' + internalSubjectCourseType + ')' : ''}${subjectExtra}`;
    doc.text(subjectText, marginLeft, yPos);
    yPos += 5;

    // ── Details line ──
    doc.setFontSize(8);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(60, 60, 60);
    const detailParts = [];
    if (batch) detailParts.push(`Batch: ${batch}`);
    if (academicYear) detailParts.push(`Academic Year: ${academicYear}`);
    if (semester) detailParts.push(`Semester: ${semester}`);
    if (section) detailParts.push(`Section: ${section}`);
    if (programme) detailParts.push(`Programme: ${programme}`);
    if (department) detailParts.push(`Department: ${department}`);
    doc.text(detailParts.join('  |  '), marginLeft, yPos);
    yPos += 4;

    // ── Course type line ──
    if (overallInternalPct > 0) {
      doc.setFont(undefined, 'italic');
      doc.setTextColor(100, 100, 100);
      doc.text(`Course Type: ${overallCourseType} | Internal Weightage: ${overallInternalPct}%`, marginLeft, yPos);
      yPos += 4;
    }

    // ── Thin separator ──
    doc.setDrawColor(200, 200, 200);
    doc.setLineWidth(0.2);
    doc.line(marginLeft, yPos, pageWidth - marginRight, yPos);
    yPos += 3;

    // ── Table headers ──
    const headers = [['#', 'Reg No', 'Student Name']];
    overallExamColumns.forEach(col => {
      col.exams.forEach(ex => {
        headers[0].push(ex.examName);
      });
      headers[0].push(col.bestCount ? `${col.category}\nSubtotal (Best ${col.bestCount})` : `${col.category}\nSubtotal`);
    });
    headers[0].push('Overall %');
    headers[0].push('Round Off');

    // ── Table rows ──
    const rows = [];
    Object.entries(overallStudentData)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([reg, sData], idx) => {
        const row = [String(idx + 1), reg, sData.name || reg];
        let overallTotal = 0;
        overallExamColumns.forEach(col => {
          const catTotal = computeCategorySubtotal(col, sData.exams);
          col.exams.forEach(ex => {
            const eData = sData.exams?.[ex.id];
            if (eData) {
              if (eData.absent) {
                row.push({ content: 'AB', styles: { textColor: [220, 38, 38], fontStyle: 'bold' } });
              } else {
                const lines = [`${eData.scored}/${eData.maxMarks}`, `(${eData.pct}%)`];
                if (col.hasExamWeights && ex.examWeightage > 0) lines.push(`W:${eData.weightedPct}%`);
                row.push({ content: lines.join('\n'), styles: { fontSize: 6.5 } });
              }
            } else {
              row.push({ content: '0', styles: { textColor: [220, 38, 38], fontStyle: 'bold' } });
            }
          });
          row.push({ content: `${catTotal}%`, styles: { fontStyle: 'bold', fontSize: 7 } });
          overallTotal += catTotal * (col.catWeight / 100);
        });
        const finalValue = overallInternalPct > 0
          ? Math.round(overallTotal * overallInternalPct) / 100
          : Math.round(overallTotal * 100) / 100;
        const rawTotal = Math.round(overallTotal * 100) / 100;
        const breakdownLines = [`${finalValue}%`];
        if (overallInternalPct > 0) {
          breakdownLines.push(`${rawTotal} × ${overallInternalPct}%`);
        }
        row.push({ content: breakdownLines.join('\n'), styles: { fontStyle: 'bold', fillColor: [236, 253, 245], fontSize: 7 } });
        row.push({ content: String(Math.round(finalValue)), styles: { fontStyle: 'bold', fillColor: [254, 243, 199], fontSize: 8 } });
        rows.push(row);
      });

    // ── Column styles ──
    const catColorMap = {
      'Written Test': [37, 99, 235],
      'Activity': [234, 88, 12],
      'Practical': [8, 145, 178],
      'Project': [217, 119, 6],
    };
    const colStyles = {
      0: { halign: 'center', fontStyle: 'bold', fontSize: 7 },     // #
      1: { halign: 'left', fontStyle: 'bold', fontSize: 7 },       // Reg No
      2: { halign: 'left', cellPadding: 2, fontSize: 7 },          // Student Name
    };

    let ci = 3;
    overallExamColumns.forEach(col => {
      const catColor = catColorMap[col.category] || [100, 100, 100];
      col.exams.forEach(() => { colStyles[ci] = { halign: 'center', fontSize: 6.5 }; ci++; });
      colStyles[ci] = { halign: 'center', fontStyle: 'bold', fontSize: 7, textColor: catColor }; ci++;
    });
    // Overall %
    colStyles[ci] = { halign: 'center', fontStyle: 'bold', fillColor: [236, 253, 245], fontSize: 7 }; ci++;
    // Round Off
    colStyles[ci] = { halign: 'center', fontStyle: 'bold', fillColor: [254, 243, 199], fontSize: 8 };

    autoTable(doc, {
      head: headers,
      body: rows,
      startY: yPos,
      tableWidth: contentWidth,
      styles: {
        fontSize: 7,
        cellPadding: 1.8,
        halign: 'center',
        overflow: 'linebreak',
        linebreak: [''],
        textColor: [30, 30, 30],
        lineWidth: 0.1,
      },
      headStyles: {
        fillColor: [18, 12, 122],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7,
        cellPadding: 1.8,
        halign: 'center',
        valign: 'middle',
      },
      columnStyles: colStyles,
      alternateRowStyles: { fillColor: [248, 247, 255] },
      margin: { left: marginLeft, right: marginRight },
      didDrawPage: (data) => {
        // Footer on every page
        const fY = pageHeight - 12;
        doc.setFontSize(7);
        doc.setTextColor(150, 150, 150);
        doc.setFont(undefined, 'normal');
        doc.text('C.K. College of Engineering & Technology', marginLeft, fY);
        doc.text(`Page ${doc.internal.getNumberOfPages()}`, pageWidth - marginRight, fY, { align: 'right' });
      },
    });

    // ── Signatures ──
    const finalY = doc.lastAutoTable.finalY || yPos;
    const sigY = Math.min(finalY + 18, pageHeight - 18);
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.setFont(undefined, 'normal');
    const sigSpacing = contentWidth / 4;
    const sigBaseX = marginLeft + sigSpacing;

    // Signature lines
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.2);
    [sigBaseX, sigBaseX + sigSpacing, sigBaseX + sigSpacing * 2].forEach(x => {
      doc.line(x - 20, sigY, x + 20, sigY);
    });

    doc.setFont(undefined, 'bold');
    doc.text('Faculty Signature', sigBaseX, sigY + 4, { align: 'center' });
    doc.text('HOD Signature', sigBaseX + sigSpacing, sigY + 4, { align: 'center' });
    doc.text('Principal Signature', sigBaseX + sigSpacing * 2, sigY + 4, { align: 'center' });

    doc.save(`Internal_Marks_Report_${batch || "Report"}_${internalSubject || "Subject"}.pdf`);
  };

  const handleSaveStudents = async () => {
    if (!batch || !programme || !department) return;

    const progKey = formatProgrammeKey(programme);
    const sectionSuffix = section ? `_${sanitizeKey(section)}` : '';
    const studentDocId = `${sanitizeKey(batch)}_${progKey}_${sanitizeKey(department)}${sectionSuffix}`;
    const studentRef = doc(db, 'students', studentDocId);

    const dataToSave = {
      _meta: {
        batch: batch,
        count: students.length,
        department: department,
        programme_name: programme
      },
      _order: students.map(s => s.reg)
    };

    students.forEach(s => {
      if (s.reg && s.name) {
        dataToSave[s.reg] = s.name;
      }
    });

    // Store regNo overrides for students where regNo is provided
    const regNoOverrides = {};
    students.forEach(s => {
      if (s.reg && s.regNo) {
        regNoOverrides[s.reg] = s.regNo;
      }
    });
    if (Object.keys(regNoOverrides).length > 0) {
      dataToSave._regNos = regNoOverrides;
    }

    // Store active/inactive status
    const statusMap = {};
    students.forEach(s => {
      if (s.reg) {
        statusMap[s.reg] = s.status || "active";
      }
    });
    dataToSave._status = statusMap;

    try {
      // Update student_section_index FIRST so onSnapshot reads fresh data
      if (section && students.some(s => s.reg)) {
        const sectionIndexRef = doc(db, 'student_section_index', studentDocId);
        const updateData = {};
        students.forEach(s => {
          if (s.reg && s.name) {
            updateData[s.reg] = {
              admissionNo: s.reg,
              regNo: s.regNo || "",
              name: s.name
            };
          }
        });
        if (Object.keys(updateData).length > 0) {
          await setDoc(sectionIndexRef, updateData, { merge: true });
        }
      }

      // Sync dual-ID mapping (admissionNo <-> regNo) to student_index & existing user accounts
      try {
        const syncPromises = [];
        students.forEach(s => {
          const admNo = String(s.reg || "").trim();
          const rNo = String(s.regNo || "").trim();
          if (!admNo) return;
          const idxPayload = {
            studentDocId,
            section: section || "",
            batch,
            programme,
            department,
            name: s.name || "",
            admissionNo: admNo,
            regNo: rNo || "",
            updatedAt: new Date().toISOString()
          };
          syncPromises.push(setDoc(doc(db, 'student_index', sanitizeKey(admNo)), idxPayload, { merge: true }));
          if (rNo && rNo !== admNo) {
            syncPromises.push(setDoc(doc(db, 'student_index', sanitizeKey(rNo)), idxPayload, { merge: true }));
            // Also update existing student user account if they registered with admissionNo earlier
            syncPromises.push(
              getDocs(query(collection(db, 'users'), where('regNo', '==', admNo)))
                .then(uSnap => Promise.all(uSnap.docs.map(uDoc =>
                  setDoc(doc(db, 'users', uDoc.id), {
                    regNo: rNo,
                    admissionNo: admNo,
                    universityRegNo: rNo,
                    linkedIds: [admNo, rNo]
                  }, { merge: true })
                )))
                .catch(() => {})
            );
          }
        });
        if (syncPromises.length > 0) {
          await Promise.all(syncPromises);
        }
      } catch (idxErr) {
        console.warn("student_index dual-ID sync warning:", idxErr);
      }

      // Preserve extra admission data from existing doc & persist joiningAY, joiningSem, statusByAY, statusBySem
      try {
        const snap = await getDoc(studentRef);
        const selSemNum = deriveSemesterNumber(semester);
        const semKey = (academicYear && selSemNum != null) ? `${academicYear}_${selSemNum}` : null;

        if (snap.exists()) {
          const snapData = snap.data();
          if (snapData._student_data) dataToSave._student_data = snapData._student_data;

          const existingJoiningAY = snapData._joiningAY ? { ...snapData._joiningAY } : {};
          const existingJoiningSem = snapData._joiningSem ? { ...snapData._joiningSem } : {};
          students.forEach(s => {
            if (s.reg && !existingJoiningAY[s.reg] && academicYear) {
              existingJoiningAY[s.reg] = academicYear;
            }
            if (s.reg && existingJoiningSem[s.reg] == null && selSemNum != null) {
              existingJoiningSem[s.reg] = selSemNum;
            }
          });
          dataToSave._joiningAY = existingJoiningAY;
          dataToSave._joiningSem = existingJoiningSem;

          if (snapData._joiningDate) dataToSave._joiningDate = snapData._joiningDate;

          // Preserve global _status if editing within a specific semester or academic year
          if ((semKey || academicYear) && snapData._status) {
            dataToSave._status = snapData._status;
          }

          const existingStatusByAY = snapData._statusByAY ? { ...snapData._statusByAY } : {};
          if (academicYear) {
            existingStatusByAY[academicYear] = {
              ...(existingStatusByAY[academicYear] || {}),
              ...statusMap
            };
            dataToSave._statusByAY = existingStatusByAY;
          } else if (snapData._statusByAY) {
            dataToSave._statusByAY = snapData._statusByAY;
          }

          const existingStatusBySem = snapData._statusBySem ? { ...snapData._statusBySem } : {};
          if (semKey) {
            existingStatusBySem[semKey] = {
              ...(existingStatusBySem[semKey] || {}),
              ...statusMap
            };
            dataToSave._statusBySem = existingStatusBySem;
          } else if (snapData._statusBySem) {
            dataToSave._statusBySem = snapData._statusBySem;
          }

          const existingInactiveFromSem = snapData._inactiveFromSem ? { ...snapData._inactiveFromSem } : {};
          if (selSemNum != null) {
            students.forEach(s => {
              if (s.reg) {
                if (statusMap[s.reg] === "inactive") {
                  existingInactiveFromSem[s.reg] = selSemNum;
                } else if (statusMap[s.reg] === "active" && existingInactiveFromSem[s.reg] === selSemNum) {
                  delete existingInactiveFromSem[s.reg];
                }
              }
            });
            dataToSave._inactiveFromSem = existingInactiveFromSem;
          } else if (snapData._inactiveFromSem) {
            dataToSave._inactiveFromSem = snapData._inactiveFromSem;
          }
        } else {
          if (academicYear) {
            const newJoiningAY = {};
            students.forEach(s => {
              if (s.reg) newJoiningAY[s.reg] = academicYear;
            });
            dataToSave._joiningAY = newJoiningAY;
            dataToSave._statusByAY = { [academicYear]: statusMap };
          }
          if (selSemNum != null) {
            const newJoiningSem = {};
            students.forEach(s => {
              if (s.reg) newJoiningSem[s.reg] = selSemNum;
            });
            dataToSave._joiningSem = newJoiningSem;
          }
          if (semKey) {
            dataToSave._statusBySem = { [semKey]: statusMap };
          }
        }
      } catch (_) {}
      await setDoc(studentRef, dataToSave);

      setIsEditing(false);
      setSuccessMessage("Student list saved successfully!");
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    } catch (error) {
      console.error("Save error:", error);
      showAlert("Error", "Failed to save students. Check your database rules.");
    }
  };

  const logTableStyle = {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "10px",
    border: "1.5px solid #000"
  };

  const logCellStyle = {
    border: "1px solid #000",
    padding: "4px"
  };

  const printLogTemplate = () => {
    try {
      const contentEl = document.getElementById('log-print-content');
      const content = contentEl ? contentEl.innerHTML : null;
      if (!content) {
        showAlert('Print error', 'Nothing to print');
        return;
      }

      const win = window.open('', '_blank');
      const styles = `
        <style>
          @page { size: A4; margin: 10mm; }
          html,body { margin:0; padding:0; font-family: Arial, sans-serif; color: #111; }
          table { border-collapse: collapse; width: 100%; }
          td, th { border: 1px solid #000; padding: 4px; font-size: 10px; }
        </style>
      `;

      win.document.write('<!doctype html><html><head><title>Internal Assessment Log</title>' + styles + '</head><body>' + content + '</body></html>');
      win.document.close();
      win.focus();
      setTimeout(() => { try { win.print(); win.close(); } catch (e) { console.error(e); } }, 500);
    } catch (err) {
      console.error(err);
      showAlert('Print error', 'Unable to print the log template.');
    }
  };

  return (
    <Layout title="Reports">
      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          body * { visibility: hidden; }
          #log-report-print-area, #log-report-print-area * { visibility: visible; }
          #log-report-print-area {
            position: absolute;
            left: 0;
            top: 0;
            width: 210mm;
            box-shadow: none !important;
          }
          .no-print { display: none !important; }
          .fixed, .overflow-y-auto { position: static !important; overflow: visible !important; }
        }
      `}</style>
      {/* Main Content */}
      <div className="p-4 sm:p-6 md:p-8 w-full max-w-[1720px] 2xl:max-w-[1800px] mx-auto">
        {/* Selection Card */}
        <div className="bg-white rounded-3xl shadow-xl p-4 sm:p-6 md:p-8 mb-6 sm:mb-10 border border-white/20">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6 md:gap-8">
            {/* Programme */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Programme Name</label>
              <div className="relative">
                <select
                  value={programme}
                  onChange={(e) => {
                    setProgramme(e.target.value);
                    setDepartment("");
                    setSyllabusData(null);
                    setBatch("");
                    setAcademicYear("");
                    setSemester("");
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setConsolidationData(null);
                    if (module === "students") setLoadingStudents(true);
                    if (module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator") setLoadingSyllabus(true);
                    if (module === "question-paper-generator") setLoadingQPs(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                >
                  <option value="">Choose Programme</option>
                  {filteredProgrammes.map(prog => (
                    <option key={prog} value={prog}>{formatProgDisplay(prog)}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Department */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Department</label>
              <div className="relative">
                <select
                  disabled={!programme}
                  value={department}
                  onChange={(e) => {
                    setDepartment(e.target.value);
                    setSyllabusData(null);
                    setBatch("");
                    setAcademicYear("");
                    setSemester("");
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setConsolidationData(null);
                    if (module === "students") setLoadingStudents(true);
                    if (module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator") setLoadingSyllabus(true);
                    if (module === "question-paper-generator") setLoadingQPs(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                >
                  <option value="">Choose Department</option>
                  {filteredDepartments.map(dept => (
                    <option key={dept} value={dept}>{dept}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Module */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Module</label>
              <div className="relative">
                <select
                  value={module}
                  onChange={(e) => {
                    setModule(e.target.value);
                    setSyllabusData(null);
                    setBatch("");
                    setAcademicYear("");
                    setSemester("");
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setConsolidationData(null);
                    if (e.target.value === "students") setLoadingStudents(true);
                    if (e.target.value === "syllabus" || e.target.value === "consolidation" || e.target.value === "log-report" || e.target.value === "question-paper-generator") setLoadingSyllabus(true);
                    if (e.target.value === "question-paper-generator") setLoadingQPs(true);
                    if (e.target.value === "consolidation" || e.target.value === "log-report") setLoadingConsolidation(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                >
                  <option value="">Choose Module</option>
                  <option value="syllabus">Syllabus</option>
                  <option value="students">Student Name List</option>
                  <option value="question-paper-generator">Question Bank</option>
                  <option value="internal">Internal</option>
                  <option value="timetable">Time Table</option>
                  <option value="consolidation">Consolidation</option>
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Batch */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Batch</label>
              <div className="relative">
                <select
                  value={batch}
                  onChange={(e) => {
                    setBatch(e.target.value);
                    setAcademicYear("");
                    setSemester("");
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setSyllabusData(null);
                    setConsolidationData(null);
                    if (module === "students") setLoadingStudents(true);
                    if (module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator") setLoadingSyllabus(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                >
                  <option value="">Choose Batch</option>
                  {getActiveBatches(formatProgrammeKey(programme)).map(b => (
                    <option key={b} value={b}>{formatBatchDisplay(b)}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Section */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Section</label>
              <div className="relative">
                <select
                  disabled={!batch}
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                >
                  <option value="">{batch && availableSections.length === 0 ? "No sections configured" : "No Section"}</option>
                  {availableSections.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Academic Year */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Academic Year</label>
              <div className="relative">
                <select
                  disabled={!batch}
                  value={academicYear}
                  onChange={(e) => {
                    setAcademicYear(e.target.value);
                    setSemester("");
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setSyllabusData(null);
                    setConsolidationData(null);
                    if (module === "students") setLoadingStudents(true);
                    if (module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator") setLoadingSyllabus(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                >
                  <option value="">{module === "students" ? "All Academic Years" : "Select Academic Year"}</option>
                  {getAcademicYears().map(year => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Semester */}
            <div className="space-y-2">
              <label className="text-sm font-bold text-zinc-600 ml-1">Select Semester</label>
              <div className="relative">
                <select
                  disabled={!academicYear}
                  value={semester}
                  onChange={(e) => {
                    setSemester(e.target.value);
                    setSelectedSubject("");
                    setExtraSubject("");
                    setInternalSubject("");
                    setSelectedInternalExam("");
                    setSelectedExam("");
                    setSyllabusData(null);
                    setConsolidationData(null);
                    if (module === "students") setLoadingStudents(true);
                    if (module === "syllabus" || module === "consolidation" || module === "log-report" || module === "question-paper-generator") setLoadingSyllabus(true);
                  }}
                  className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                >
                  <option value="">{module === "students" ? "All Semesters" : "Choose Semester"}</option>
                  {getSemesters().map(sem => (
                    <option key={sem} value={sem}>{sem}</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
              </div>
            </div>

            {/* Subject (Consolidation only) */}
            {(module === "consolidation" || module === "log-report") && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span>Select Subject</span>
                    {extraSubject && activeSubjectCourseType && (
                      <span className="px-2.5 py-0.5 bg-indigo-50 text-[#120c7a] text-[10px] font-black rounded-full border border-indigo-200 uppercase tracking-wider shadow-xs animate-in fade-in duration-200">
                        {activeSubjectCourseType}
                      </span>
                    )}
                  </span>
                </label>
                <div className="relative">
                  <select
                    disabled={!semester}
                    value={extraSubject}
                    onChange={(e) => {
                      setExtraSubject(e.target.value);
                      setConsolidationView('latest');
                      if (e.target.value) setLoadingConsolidation(true);
                    }}
                    className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                  >
                    <option value="">Choose Subject</option>
                    {syllabusData?.semesters?.[deriveSemesterNumber(semester)]
                      ?.filter(sub => sub != null && sub.isActive !== false)
                      ?.filter(sub => userAssignments.length === 0 || userAssignments.includes(sub.code))
                      ?.map(sub => (
                        <option key={sub.code} value={sub.code}>{sub.code} - {sub.name}</option>
                      ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                </div>
              </div>
            )}

            {/* Consolidation View Selector */}
            {(module === "consolidation" || module === "log-report") && extraSubject && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1">{module === "log-report" ? "Assessment" : "Consolidation View"}</label>
                <div className="relative">
                  <select
                    value={consolidationView}
                    onChange={(e) => setConsolidationView(e.target.value)}
                    className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                  >
                    {allExamsCompleted && (
                      <option value="final">Final Attainment (Direct + Indirect)</option>
                    )}
                    {consolidationChildren.map(c => (
                      <option key={c.key} value={c.key}>{c.label || c.key}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                </div>
                {!allExamsCompleted && consolidationExpectedExams.length > 0 && (
                  <div className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Final attainment is not available because mark entry is not completed for this subject.
                    {missingMandatoryExams.length > 0 && (
                      <span> Pending exam(s): {missingMandatoryExams.map(e => e.examName || e.id).join(', ')}.</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Subject (Internal only) */}
            {module === "internal" && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span>Select Subject</span>
                    {internalSubject && activeSubjectCourseType && (
                      <span className="px-2.5 py-0.5 bg-indigo-50 text-[#120c7a] text-[10px] font-black rounded-full border border-indigo-200 uppercase tracking-wider shadow-xs animate-in fade-in duration-200">
                        {activeSubjectCourseType}
                      </span>
                    )}
                  </span>
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <select
                      disabled={!semester}
                      value={internalSubject}
                      onChange={(e) => {
                        setInternalSubject(e.target.value);
                        setSelectedInternalExam("");
                      }}
                      className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                    >
                      <option value="">Choose Subject</option>
                      {syllabusData?.semesters?.[deriveSemesterNumber(semester)]
                        ?.filter(sub => sub != null && sub.isActive !== false)
                        ?.filter(sub => userAssignments.length === 0 || userAssignments.includes(sub.code))
                        ?.map(sub => (
                          <option key={sub.code} value={sub.code}>{sub.code} - {sub.name}</option>
                        ))}
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                  </div>
                  {internalSubject && activeSubjectCourseType && (
                    <span className="shrink-0 self-stretch flex items-center px-3 py-1 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-bold text-[#120c7a] whitespace-nowrap">
                      {activeSubjectCourseType}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Internal Exam Marks Selector */}
            {module === "internal" && internalSubject && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1">
                  Select Exam
                </label>
                <div className="relative">
                  <select
                    value={selectedInternalExam}
                    onChange={(e) => setSelectedInternalExam(e.target.value)}
                    className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                  >
                    <option value="">Choose Exam</option>
                      {filteredInternalExams.map(ex => (
                        <option key={ex.id} value={ex.id}>
                          {ex.examName} - {ex.displayTotal ?? ex.totalMarks ?? "N/A"} Marks
                        </option>
                      ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                </div>
              </div>
            )}

            {/* Subject (Question Paper only) */}
            {module === "question-paper-generator" && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span>Select Subject</span>
                    {selectedSubject && activeSubjectCourseType && (
                      <span className="px-2.5 py-0.5 bg-indigo-50 text-[#120c7a] text-[10px] font-black rounded-full border border-indigo-200 uppercase tracking-wider shadow-xs animate-in fade-in duration-200">
                        {activeSubjectCourseType}
                      </span>
                    )}
                  </span>
                </label>
                <div className="relative">
                  <select
                    disabled={!semester}
                    value={selectedSubject}
                    onChange={(e) => {
                      setSelectedSubject(e.target.value);
                      setSelectedExam("");
                    }}
                    className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                  >
                    <option value="">Choose Subject</option>
                    {Array.from(new Set([
                      ...(syllabusData?.semesters?.[deriveSemesterNumber(semester)]
                        ?.filter(sub => sub != null && sub.isActive !== false)
                        ?.filter(sub => userAssignments.length === 0 || userAssignments.includes(sub.code))
                        ?.map(sub => `${sub.code} - ${sub.name}`) || []),
                      ...getQPFilterOptions('subject')
                    ])).map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                </div>
              </div>
            )}

            {/* Exam (Question Paper only) */}
            {module === "question-paper-generator" && (
              <div className="space-y-2">
                <label className="text-sm font-bold text-zinc-600 ml-1">Select Exam</label>
                <div className="relative">
                  <select
                    disabled={!selectedSubject}
                    value={selectedExam}
                    onChange={(e) => setSelectedExam(e.target.value)}
                    className="w-full appearance-none bg-[#f0f0fa] border border-zinc-200 rounded-xl px-4 py-3 pr-10 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium disabled:opacity-50"
                  >
                    <option value="">Choose Exam</option>
                    {Array.from(new Set([
                      ...expectedExams.map(ex => ex.examName),
                      ...getQPFilterOptions('exam')
                    ])).map(ex => (
                      <option key={ex} value={ex}>{ex}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" size={18} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Internal Exam Marks Section */}
        {module === "internal" && selectedInternalExam && selectedInternalExam !== '__overall__' && (
          <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500 mb-6 sm:mb-10">
            <div className="bg-zinc-50 px-4 sm:px-6 md:px-8 py-4 border-b border-zinc-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center text-blue-600 shrink-0">
                  <FileText size={18} />
                </div>
                <h3 className="font-bold text-zinc-800 tracking-tight text-sm sm:text-base">
                  {(() => { const c = Object.entries(ciaConfigs || {}).find(([id]) => id === selectedInternalExam)?.[1]; return c?.examName || selectedInternalExam; })()}
                </h3>
                <span className="text-xs bg-blue-100 text-blue-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-widest whitespace-nowrap">
                  {(() => {
                    const c = Object.entries(ciaConfigs || {}).find(([id]) => id === selectedInternalExam)?.[1];
                    if (c?.isAssignment) return "Activity";
                    if (c?.isProject) return "Project";
                    if (c?.isPractical) return "Practical";
                    return "Assessment";
                  })()} Marks
                </span>
                <span className="text-xs bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-full font-medium whitespace-nowrap hidden sm:inline-block">
                  {batch} • {programme} • {department} {section ? `(Sec-${section})` : ''}
                </span>
              </div>
            </div>

            <div className="p-4 sm:p-6 md:p-8">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="bg-zinc-50">
                      <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100 w-[30%]">Admission Number</th>
                      <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100 w-[40%]">Student Name</th>
                      <th className="text-center p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100 w-[30%]">Mark (out of {selectedInternalTotal})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {loadingInternalMarks ? (
                      <tr>
                        <td colSpan={3} className="text-center py-12 text-zinc-400 italic">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                            <span>Loading marks...</span>
                          </div>
                        </td>
                      </tr>
                    ) : internalMarksRows.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center py-12 text-zinc-400 italic">
                          No marks found for this exam.
                        </td>
                      </tr>
                    ) : (
                      internalMarksRows.map((row) => (
                        <tr key={row.reg} className="group border-b border-zinc-50 hover:bg-blue-50/30 transition-colors">
                          <td className="p-4">
                            <span className="text-sm font-mono text-zinc-700 font-medium">{row.reg}</span>
                          </td>
                          <td className="p-4">
                            <span className="text-sm font-medium text-zinc-800">{row.name}</span>
                          </td>
                          <td className="p-4 text-center">
                            <span className={`text-sm font-bold px-2.5 py-1 rounded-md ${passMarkPct != null && row.mark < passMarkPct ? 'text-red-600 bg-red-50' : 'text-blue-600 bg-blue-50'}`}>
                              {row.mark}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Overall Internal Marks Section (all exams with weightage) */}
        {module === "internal" && selectedInternalExam === '__overall__' && (
          <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500 mb-6 sm:mb-10">
            <div className="bg-zinc-50 px-4 sm:px-6 md:px-8 py-4 border-b border-zinc-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center text-blue-600 shrink-0">
                  <FileText size={18} />
                </div>
                <h3 className="font-bold text-zinc-800 tracking-tight text-sm sm:text-base">
                  Overall Marks — {internalSubject}
                  {internalSubjectCourseType && <span className="ml-2 text-xs font-normal text-zinc-500">({internalSubjectCourseType})</span>}
                </h3>
                <span className="text-xs bg-zinc-100 text-zinc-600 px-2 py-0.5 rounded-full font-medium whitespace-nowrap hidden sm:inline-block">
                  {batch} • {programme} • {department} {section ? `(Sec-${section})` : ''}
                </span>
              </div>
              <button
                onClick={downloadOverallPDF}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm shrink-0"
              >
                <Download size={14} /> Download PDF
              </button>
            </div>
            <div className="p-4 sm:p-6 md:p-8">
              {loadingOverall ? (
                <div className="flex flex-col items-center justify-center py-12 text-zinc-400 italic">
                  <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                  <span>Loading overall marks...</span>
                </div>
              ) : overallExamColumns.length === 0 || Object.keys(overallStudentData).length === 0 ? (
                <div className="text-center py-12 text-zinc-400 italic">
                  {!internalSubjectCourseType
                    ? 'Subject has no course type configured.'
                    : 'No marks data found for this subject\'s exams.'}
                </div>
              ) : (
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <table className="w-full border-collapse min-w-[600px]">
                    <thead>
                      <tr className="bg-zinc-50">
                        <th className="text-left p-2 sm:p-3 text-[10px] font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-200 sticky left-0 bg-zinc-50 z-10 whitespace-nowrap" rowSpan={2}>Reg No</th>
                        <th className="text-left p-2 sm:p-3 text-[10px] font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-200 sticky left-[90px] bg-zinc-50 z-10 whitespace-nowrap" rowSpan={2}>Student Name</th>
                        {overallExamColumns.map(col => (
                          <th key={col.category} colSpan={col.exams.length + 1} className="text-center p-1.5 sm:p-2 text-[10px] font-bold uppercase tracking-wider border-b border-r border-zinc-200 bg-slate-100/50 whitespace-nowrap"
                            style={{ color: col.category === 'Written Test' ? '#2563eb' : col.category === 'Activity' ? '#ea580c' : col.category === 'Practical' ? '#0891b2' : col.category === 'Project' ? '#d97706' : '#7c3aed' }}>
                            {col.category} {col.catWeight > 0 ? `(WT: ${col.catWeight}%)` : ''}{col.bestCount ? ` — Best of ${col.bestCount}` : ''}
                          </th>
                        ))}
                        <th className="text-center p-1.5 sm:p-2 text-[10px] font-bold uppercase tracking-wider border-b border-zinc-200 bg-emerald-50 whitespace-nowrap text-emerald-700" rowSpan={2}>
                          Overall %{overallInternalPct > 0 && <span className="block text-[8px] font-normal text-emerald-500">({overallCourseType}: {overallInternalPct}%)</span>}
                        </th>
                        <th className="text-center p-1.5 sm:p-2 text-[10px] font-bold uppercase tracking-wider border-b border-zinc-200 bg-amber-50 whitespace-nowrap text-amber-700" rowSpan={2}>
                          Round Off
                        </th>
                      </tr>
                      <tr className="bg-zinc-50/50">
                        {overallExamColumns.flatMap(col => [
                          ...col.exams.map(ex => (
                            <th key={ex.id} className="text-center p-1.5 sm:p-2 text-[9px] font-bold text-zinc-500 border-b border-zinc-200 whitespace-nowrap">
                              <div className="truncate max-w-[100px]">{ex.examName}</div>
                              <div className="text-[8px] text-zinc-400 font-normal">Max: {ex.totalMarks}</div>
                              {col.hasExamWeights && ex.examWeightage != null && ex.examWeightage > 0 && <div className="text-[8px] text-blue-500">Wt: {ex.examWeightage}%</div>}
                            </th>
                          )),
                          <th key={`cat-${col.category}`} className="text-center p-1.5 sm:p-2 text-[9px] font-bold border-b border-zinc-200 whitespace-nowrap" style={{ color: col.category === 'Written Test' ? '#2563eb' : col.category === 'Activity' ? '#ea580c' : col.category === 'Practical' ? '#0891b2' : col.category === 'Project' ? '#d97706' : '#7c3aed' }}>
                            <div>{col.category}</div>
                            <div>Subtotal</div>
                            {col.bestCount ? <div className="text-[8px] text-amber-600 font-semibold">(Best {col.bestCount})</div> : null}
                          </th>
                        ])}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {Object.entries(overallStudentData)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([reg, sData]) => {
                          let overallTotal = 0;
                          const catTotals = {};
                          overallExamColumns.forEach(col => {
                            const catTotal = computeCategorySubtotal(col, sData.exams);
                            catTotals[col.category] = catTotal;
                            overallTotal += catTotal * (col.catWeight / 100);
                          });
                          return (
                          <tr key={reg} className="hover:bg-blue-50/30 transition-colors">
                            <td className="p-2 sm:p-3 text-xs font-mono text-zinc-700 font-medium sticky left-0 bg-white z-[5] whitespace-nowrap">{reg}</td>
                            <td className="p-2 sm:p-3 text-xs font-medium text-zinc-800 sticky left-[90px] bg-white z-[5] whitespace-nowrap">{sData.name}</td>
                            {overallExamColumns.flatMap(col => [
                              ...col.exams.map(ex => {
                                const exam = sData.exams?.[ex.id];
                                return (
                                  <td key={ex.id} className="p-1 sm:p-2 text-center border-b border-zinc-50">
                                    {exam ? (
                                      exam.absent ? (
                                        <span className="text-[11px] sm:text-xs font-bold text-red-500">AB</span>
                                      ) : (
                                        <div className="flex flex-row items-center justify-center gap-1 whitespace-nowrap">
                                          <span className="text-[11px] sm:text-xs font-bold text-zinc-700">{exam.scored}/{exam.maxMarks}</span>
                                          <span className="text-[9px] sm:text-[10px] text-blue-600 font-semibold">({exam.pct}%)</span>
                                          {col.hasExamWeights && ex.examWeightage != null && ex.examWeightage > 0 && (
                                            <span className="text-[8px] sm:text-[9px] text-emerald-600 font-medium">W:{exam.weightedPct}%</span>
                                          )}
                                        </div>
                                      )
                                    ) : (
                                      <span className="text-[11px] sm:text-xs font-bold text-red-500">0</span>
                                    )}
                                  </td>
                                );
                              }),
                              <td key={`cat-${col.category}`} className="p-1 sm:p-2 text-center border-b border-zinc-100 font-bold" style={{ color: col.category === 'Written Test' ? '#2563eb' : col.category === 'Activity' ? '#ea580c' : col.category === 'Practical' ? '#0891b2' : col.category === 'Project' ? '#d97706' : '#7c3aed' }}>
                                <span className="text-[11px] sm:text-xs">{catTotals[col.category] ?? '-'}%</span>
                              </td>
                            ])}
                            <td className={`p-1 sm:p-2 text-center border-b border-zinc-100 ${passMarkPct != null && (overallInternalPct > 0 ? Math.round(overallTotal * overallInternalPct) / 100 : Math.round(overallTotal * 100) / 100) < passMarkPct ? 'bg-red-50' : 'bg-emerald-50/50'}`}>
                              <span className={`text-[11px] sm:text-xs font-black ${passMarkPct != null && (overallInternalPct > 0 ? Math.round(overallTotal * overallInternalPct) / 100 : Math.round(overallTotal * 100) / 100) < passMarkPct ? 'text-red-600' : 'text-emerald-700'}`}>{overallInternalPct > 0 ? Math.round(overallTotal * overallInternalPct) / 100 : Math.round(overallTotal * 100) / 100}%</span>
                              {overallInternalPct > 0 && <div className="text-[8px] text-emerald-500 font-normal">{Math.round(overallTotal * 100) / 100} × {overallInternalPct}%</div>}
                            </td>
                            <td className="p-1 sm:p-2 text-center border-b border-zinc-100 bg-amber-50/50">
                              <span className="text-[11px] sm:text-xs font-black text-amber-700">{Math.round(overallInternalPct > 0 ? Math.round(overallTotal * overallInternalPct) / 100 : Math.round(overallTotal * 100) / 100)}</span>
                            </td>
                          </tr>
                        );})}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Student List Section */}
        {module === "students" && programme && department && batch && (
          <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <h3 className="font-bold text-zinc-800">Student Name List</h3>
                <span className="text-xs bg-blue-100 text-blue-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                  {batch} • {programme} • {department}{academicYear ? ` • AY: ${academicYear}` : ""}{semester ? ` • ${semester}` : ""}
                </span>
              </div>
              <div className="flex gap-2">
                {!isEditing ? (
                  <button
                    onClick={() => setIsEditing(true)}
                    className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-1.5 rounded-lg text-sm font-bold transition-all shadow-sm"
                  >
                    Edit
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => {
                        showConfirm(
                          "Clear Students",
                          "Are you sure you want to clear all students?",
                          () => setStudents([])
                        );
                      }}
                      className="bg-red-100 hover:bg-red-200 text-red-600 px-4 py-1.5 rounded-lg text-sm font-bold transition-all"
                    >
                      Clear All
                    </button>
                    <button
                      onClick={() => setIsEditing(false)}
                      className="bg-zinc-200 hover:bg-zinc-300 text-zinc-700 px-4 py-1.5 rounded-lg text-sm font-bold transition-all"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveStudents}
                      className="bg-green-500 hover:bg-green-600 text-white px-4 py-1.5 rounded-lg text-sm font-bold transition-all shadow-sm"
                    >
                      Save
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="p-8">
              {loadingStudents ? (
                <div className="flex flex-col items-center justify-center py-20 text-zinc-400 italic">
                  <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                  Loading students...
                </div>
              ) : students.length === 0 && !isEditing ? (
                <div className="text-center py-20 text-zinc-400 italic">
                  No students found for the selected filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="bg-zinc-50">
                        {isEditing && <th className="w-10 p-4"></th>}
                        {isEditing ? (
                          <>
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Register Number</th>
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Admission Number</th>
                          </>
                        ) : (
                          <>
                            {showRegNoCol && <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Register Number</th>}
                            {showAdmNoCol && <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Admission Number</th>}
                          </>
                        )}
                        <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Name</th>
                        <th className="text-center p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Status</th>
                        {isEditing && <th className="w-24 p-4 text-center text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {students.map((student, idx) => (
                        <tr
                          key={idx}
                          draggable={isEditing}
                          onDragStart={isEditing ? handleDragStart(idx) : undefined}
                          onDragOver={handleDragOver}
                          onDrop={isEditing ? handleDrop(idx) : undefined}
                          onDragEnd={handleDragEnd}
                          className={`group border-b border-zinc-50 hover:bg-blue-50/30 transition-colors ${isEditing ? 'cursor-default' : ''}`}
                        >
                          {isEditing && (
                            <td className="p-4 text-center">
                              <GripVertical
                                className="text-zinc-300 cursor-grab active:cursor-grabbing"
                                size={18}
                                onMouseDown={(e) => { e.target.closest('tr').draggable = true; }}
                              />
                            </td>
                          )}
                          {isEditing ? (
                            <>
                              <td className="p-4">
                                <input
                                  value={student.regNo || ''}
                                  onChange={(e) => handleStudentChange(idx, "regNo", e.target.value)}
                                  className="w-full bg-white border border-zinc-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                                  placeholder="Register No"
                                />
                              </td>
                              <td className="p-4">
                                <input
                                  value={student.reg}
                                  onChange={(e) => handleStudentChange(idx, "reg", e.target.value)}
                                  className="w-full bg-white border border-zinc-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                                  placeholder="Admission No"
                                />
                              </td>
                            </>
                          ) : (
                            <>
                              {showRegNoCol && (
                                <td className="p-4">
                                  <span className="text-sm font-mono text-zinc-600">{student.regNo}</span>
                                </td>
                              )}
                              {showAdmNoCol && (
                                <td className="p-4">
                                  <span className="text-sm font-mono text-zinc-600">{student.admNo}</span>
                                </td>
                              )}
                            </>
                          )}
                          <td className="p-4">
                            {isEditing ? (
                              <input
                                value={student.name}
                                onChange={(e) => handleStudentChange(idx, "name", e.target.value)}
                                className="w-full bg-white border border-zinc-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                                placeholder="Student Name"
                              />
                            ) : (
                              <span className="text-sm font-medium text-zinc-800">{student.name}</span>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            <div className="inline-flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleStudentStatus(idx)}
                                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                                  student.status !== "inactive" ? "bg-emerald-500" : "bg-zinc-300"
                                }`}
                                title={student.status !== "inactive" ? "Click to Deactivate Student" : "Click to Activate Student"}
                              >
                                <span
                                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                    student.status !== "inactive" ? "translate-x-5" : "translate-x-0"
                                  }`}
                                />
                              </button>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                                  student.status !== "inactive"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-red-50 text-red-600 border border-red-200"
                                }`}
                              >
                                {student.status !== "inactive" ? "Active" : "Inactive"}
                              </span>
                            </div>
                          </td>
                          {isEditing && (
                            <td className="p-4 flex justify-center gap-2">
                              <button
                                onClick={() => handleAddRow(idx)}
                                className="p-1.5 text-blue-500 hover:bg-blue-100 rounded-lg transition-colors"
                                title="Add Row Below"
                              >
                                <Plus size={16} />
                              </button>
                              <button
                                onClick={() => handleRemoveRow(idx)}
                                className="p-1.5 text-red-500 hover:bg-red-100 rounded-lg transition-colors"
                                title="Remove Row"
                              >
                                <Minus size={16} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                      {isEditing && students.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-4 text-center">
                            <button
                              onClick={() => setStudents([{ reg: "", name: "", regNo: "", status: "active" }])}
                              className="text-blue-500 hover:underline text-sm font-bold"
                            >
                              + Add First Student
                            </button>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Syllabus Section */}
        {module === "syllabus" && programme && department && batch && semester && (
          <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <h3 className="font-bold text-zinc-800">Syllabus Details</h3>
                <span className="text-xs bg-blue-100 text-blue-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                   {semester} • {getRegulationForBatch(formatProgrammeKey(programme), batch) || getRegulationForBatch('', batch)} • {department}
                </span>
              </div>
              {syllabusData?.file_url && (
                <a
                  href={syllabusData.file_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1"
                >
                  <Upload size={14} className="rotate-180" /> View Full Syllabus
                </a>
              )}
            </div>

            <div className="p-8">
              {loadingSyllabus ? (
                <div className="flex flex-col items-center justify-center py-20 text-zinc-400 italic">
                  <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                  Loading syllabus...
                </div>
              ) : !syllabusData || !syllabusData.semesters || !syllabusData.semesters[deriveSemesterNumber(semester)] || syllabusData.semesters[deriveSemesterNumber(semester)].length === 0 ? (
                <div className="text-center py-20 text-zinc-400 italic">
                  No syllabus data found for the selected filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="bg-zinc-50">
                        <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Subject Code</th>
                        <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Subject Name</th>
                        <th className="text-center p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Credits</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syllabusData.semesters[deriveSemesterNumber(semester)]
                        .filter(subject => subject != null && subject.isActive !== false)
                        .map((subject, idx) => (
                          <tr key={idx} className="group border-b border-zinc-50 hover:bg-blue-50/30 transition-colors">
                            <td className="p-4">
                              <span className="text-sm font-mono text-zinc-600">{subject.code}</span>
                            </td>
                            <td className="p-4">
                              <span className="text-sm font-medium text-zinc-800">{subject.name}</span>
                            </td>
                            <td className="p-4 text-center">
                              <span className="text-sm font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded-md">{subject.credits}</span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Question Paper Section */}
        {module === "question-paper-generator" && programme && department && (
          <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <h3 className="font-bold text-zinc-800">Generated Question Papers</h3>
                <span className="text-xs bg-blue-100 text-blue-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                  {programme} • {department}
                </span>
              </div>
            </div>

            <div className="p-8">
              {loadingQPs ? (
                <div className="flex flex-col items-center justify-center py-20 text-zinc-400 italic">
                  <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                  Loading question papers...
                </div>
              ) : (
                (() => {
                  const filteredQPs = questionPapers
                    .filter(qp => {
                      if (userAssignments.length === 0) return true;
                      const code = getQpSubjectCode(qp);
                      return userAssignments.includes(code) || userAssignments.includes(qp.subject);
                    })
                    .filter(qp => !batch || qp.batch === batch)
                    .filter(qp => !academicYear || qp.academic_year === academicYear)
                    .filter(qp => !semester || getSemesterLabel(qp.semester) === getSemesterLabel(deriveSemesterNumber(semester)))
                    .filter(qp => !selectedSubject || getQpSubjectDisplay(qp) === selectedSubject)
                    .filter(qp => {
                      if (!selectedExam) return true;
                      // Get the exam name for this QP
                      let qpExamName = qp.exam_name;
                      if (!qpExamName) {
                        const configId = qp.qpaper_name;
                        qpExamName = ciaConfigs[configId]?.examName || configId;
                      }
                      // Compare with selected exam
                      return qpExamName === selectedExam || qp.qpaper_name === selectedExam;
                    });

                  if (filteredQPs.length === 0) {
                    return (
                      <div className="text-center py-20 text-zinc-400 italic">
                        No generated question papers found for the selected filters.
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse">
                        <thead>
                          <tr className="bg-zinc-50">
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Batch</th>
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Academic Year</th>
                            <th className="text-center p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Semester</th>
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Subject</th>
                            <th className="text-left p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Exam</th>
                            <th className="text-center p-4 text-xs font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-100">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredQPs.map((qp, idx) => (
                            <tr key={idx} className="group border-b border-zinc-50 hover:bg-blue-50/30 transition-colors">
                              <td className="p-4">
                                <span className="text-sm font-medium text-zinc-800">{qp.batch}</span>
                              </td>
                              <td className="p-4">
                                <span className="text-sm text-zinc-600">{qp.academic_year}</span>
                              </td>
                              <td className="p-4 text-center">
                                <span className="text-sm font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded-md">{getSemesterLabel(qp.semester)}</span>
                              </td>
                              <td className="p-4">
                                <div className="flex flex-col">
                                  <span className="text-sm font-bold text-zinc-800">{getQpSubjectCode(qp)}</span>
                                  <span className="text-xs text-zinc-500 truncate max-w-[200px]">{getQpSubjectName(qp)}</span>
                                </div>
                              </td>
                              <td className="p-4">
                                <span className="text-sm font-medium text-zinc-700">
                                  {(() => {
                                    if (qp.exam_name) return qp.exam_name;
                                    const configId = qp.qpaper_name;
                                    return ciaConfigs[configId]?.examName || configId;
                                  })()}
                                </span>
                              </td>
                              <td className="p-4">
                                <div className="flex justify-center gap-2">
                                  <button
                                    onClick={() => {
                                      setSelectedQP(qp);
                                      setShowQPModal(true);
                                    }}
                                    className="p-2 text-blue-500 hover:bg-blue-100 rounded-xl transition-all"
                                    title="View Question Paper"
                                  >
                                    <Eye size={18} />
                                  </button>
                                  <button
                                    onClick={() => handleDownloadQP(qp)}
                                    className="p-2 text-green-500 hover:bg-green-100 rounded-xl transition-all"
                                    title="Download as PDF"
                                  >
                                    <Download size={18} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        )}

        {/* Consolidation Section */}
        {(module === "consolidation" || module === "log-report") && programme && department && batch && semester && extraSubject && (
          <div className="space-y-6">
            {/* CO Max Marks Summary */}
            {!isEseOverall && (
              <div className="bg-white rounded-3xl shadow-xl p-6 sm:p-8 border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500">
                <div className="flex items-center gap-2 mb-5">
                  <div className="w-2.5 h-6 bg-blue-600 rounded-full" />
                  <h4 className="text-sm font-bold text-zinc-700 uppercase tracking-wider">CO Max Marks</h4>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 sm:gap-6">
                  {consolidationCoKeys.map(co => (
                    <div key={co} className="bg-blue-50/50 rounded-2xl p-5 sm:p-6 border-2 border-blue-100/70 text-center group hover:bg-blue-50 hover:border-blue-200 transition-all duration-300 shadow-xs">
                      <p className="text-xs font-black text-blue-500 uppercase tracking-widest mb-1.5 group-hover:text-blue-600">{co}</p>
                      <p className="text-3xl sm:text-4xl font-black text-[#120c7a]">
                        {loadingConsolidation ? "..." : (consolidationData?.maxMarks?.[co] || 0)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Student Marks Table */}
            <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-150">
              <div className="bg-zinc-50 px-8 py-5 border-b border-zinc-100 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 bg-blue-100 rounded-xl flex items-center justify-center text-blue-600">
                    <Users size={20} />
                  </div>
                  <h3 className="font-bold text-zinc-800 tracking-tight text-base">
                    {isEseOverall ? "End Semester Exam Marks (Overall)" : "Student-wise CO Marks"}
                  </h3>
                  <span className="text-xs bg-blue-100 text-[#120c7a] px-3 py-1 rounded-full font-bold uppercase tracking-wider">
                    {extraSubject}
                  </span>
                  {activeSubjectCourseType && (
                    <span className="text-[10px] bg-indigo-50 text-[#120c7a] px-2.5 py-1 rounded-full font-black border border-indigo-200 uppercase tracking-widest shadow-xs">
                      {activeSubjectCourseType}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {selectedInternalAssessment && (
                    <button
                      type="button"
                      onClick={() => setShowLogTemplateModal(true)}
                      className="bg-[#120c7a] hover:bg-[#1a1298] text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm"
                    >
                      Generate Log
                    </button>
                  )}
                  <button
                    onClick={downloadConsolidationCSV}
                    className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 rounded-lg text-sm font-bold transition-all flex items-center gap-2"
                    title="Download consolidation as Excel/CSV"
                  >
                    Download as Excel
                  </button>
                </div>
              </div>

              <div className="p-6 overflow-x-auto">
                {loadingConsolidation ? (
                  <div className="flex flex-col items-center justify-center py-20 gap-4">
                    <div className="w-12 h-12 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin" />
                    <p className="text-zinc-500 font-medium animate-pulse">Fetching marks from co_attainment...</p>
                  </div>
                ) : consolidationData ? (
                  <table className="w-full border-collapse min-w-[800px]">
                    <thead>
                      <tr className="bg-zinc-100/50">
                        <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider w-16 text-center">s.no</th>
                        {showAdmNoCol && <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider text-left">Admission number</th>}
                        {isEseOverall ? (
                          <>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider text-left">Register Number</th>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider text-left">Student Name</th>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-blue-600 uppercase tracking-wider text-center">Grade</th>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-blue-600 uppercase tracking-wider text-center">GPA</th>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-blue-600 uppercase tracking-wider text-center">Mark</th>
                          </>
                        ) : (
                          <>
                            <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider text-left">name</th>
                            {showRegNoCol && <th className="border border-zinc-200 px-4 py-3 text-xs font-bold text-zinc-500 uppercase tracking-wider text-left">Register No</th>}
                            {consolidationCoKeys.map(co => (
                              <th key={co} className="border border-zinc-200 px-4 py-3 text-xs font-bold text-blue-600 uppercase tracking-wider text-center">{co}</th>
                            ))}
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {students.map((student, idx) => {
                        const totals = consolidationData.studentTotals[student.reg] || {};
                        const cutoffPct = (mappingCutoff !== "" && mappingCutoff !== null && mappingCutoff !== undefined)
                          ? Number(mappingCutoff)
                          : (passMarkPct != null ? Number(passMarkPct) : 50);

                        if (isEseOverall) {
                          const grade = totals.grade || (totals.absent ? "AB" : "-");
                          const gpa = totals.gradePoint !== undefined && totals.gradePoint !== null && totals.gradePoint !== ""
                            ? totals.gradePoint
                            : (totals.gpa !== undefined && totals.gpa !== null && totals.gpa !== "" ? totals.gpa : (totals.absent ? "0" : "-"));
                          const mark = totals.overall !== undefined && totals.overall !== null && totals.overall !== ""
                            ? totals.overall
                            : (totals.total !== undefined && totals.total !== null && totals.total !== "" ? totals.total : (totals.absent ? "0" : "-"));
                          const isFail = grade === 'U' || grade === 'RA' || grade === 'AB' || (typeof mark === 'number' && mark < cutoffPct);

                          return (
                            <tr key={student.reg} className="hover:bg-blue-50/30 transition-colors group">
                              <td className="border border-zinc-100 px-4 py-3 text-center text-sm text-zinc-500 font-medium">{idx + 1}</td>
                              {showAdmNoCol && <td className="border border-zinc-100 px-4 py-3 text-sm font-mono text-zinc-600">{student.admNo || '-'}</td>}
                              <td className="border border-zinc-100 px-4 py-3 text-sm font-mono text-zinc-600 font-semibold">{student.regNo || student.reg}</td>
                              <td className="border border-zinc-100 px-4 py-3 text-sm text-zinc-700 font-medium">{student.name}</td>
                              <td className="border border-zinc-100 px-4 py-3 text-center text-sm font-bold">
                                <span className={`inline-block px-3 py-1 rounded-lg text-xs font-black tracking-wider ${
                                  grade === 'O' ? 'bg-emerald-100 text-emerald-800' :
                                  String(grade).startsWith('A') ? 'bg-blue-100 text-blue-800' :
                                  String(grade).startsWith('B') ? 'bg-cyan-100 text-cyan-800' :
                                  String(grade).startsWith('C') ? 'bg-amber-100 text-amber-800' :
                                  isFail ? 'bg-red-100 text-red-700 font-black' :
                                  'bg-zinc-100 text-zinc-700'
                                }`}>
                                  {grade}
                                </span>
                              </td>
                              <td className="border border-zinc-100 px-4 py-3 text-center text-sm font-bold text-blue-600">
                                {gpa}
                              </td>
                              <td className={`border border-zinc-100 px-4 py-3 text-center text-sm font-black ${
                                isFail ? 'text-red-600 bg-red-50/70 font-black' : 'text-[#120c7a]'
                              }`}>
                                {mark}
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={student.reg} className="hover:bg-blue-50/30 transition-colors group">
                            <td className="border border-zinc-100 px-4 py-3 text-center text-sm text-zinc-500 font-medium">{idx + 1}</td>
                            {showAdmNoCol && <td className="border border-zinc-100 px-4 py-3 text-sm font-mono text-zinc-600">{student.admNo}</td>}
                            <td className="border border-zinc-100 px-4 py-3 text-sm text-zinc-700 font-medium">{student.name}</td>
                            {showRegNoCol && <td className="border border-zinc-100 px-4 py-3 text-sm font-mono text-zinc-600">{student.regNo}</td>}
                            {consolidationCoKeys.map(co => {
                              const isNotApplicable = consolidationData?.isPerStudentQ && !totals.absent && (totals[co] === undefined || totals[co] === null || totals[co] === "");
                              if (isNotApplicable) {
                                return (
                                  <td
                                    key={co}
                                    className="border border-zinc-100 px-4 py-3 text-center text-xs font-semibold text-slate-400 bg-slate-50/70"
                                    title="Not Applicable (student was allotted a different question)"
                                  >
                                    NA
                                  </td>
                                );
                              }
                              const rawVal = totals[co] !== undefined && totals[co] !== null && totals[co] !== "" ? Number(totals[co]) : 0;
                              const coMax = Number(totals._coMax?.[co] || consolidationData?.maxMarks?.[co] || 100);
                              // Clamp to coMax if rawVal exceeds coMax (safeguard against un-normalized historical saves)
                              const val = (coMax > 1 && consolidationView !== 'final' && rawVal > coMax) ? coMax : rawVal;
                              const valPct = coMax > 0 ? (val / coMax) * 100 : val;
                              const isBelowCutoff = valPct < cutoffPct;

                              return (
                                <td
                                  key={co}
                                  className={`border border-zinc-100 px-4 py-3 text-center text-sm font-bold transition-colors ${
                                    isBelowCutoff
                                      ? 'text-red-600 bg-red-50/70 font-black'
                                      : 'text-blue-600/80 group-hover:text-blue-600'
                                  }`}
                                  title={isBelowCutoff ? `${val} (Below cutoff: ${cutoffPct}%)` : `${val}`}
                                >
                                  {val}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                      {isEseOverall && (() => {
                        let totalMarksSum = 0;
                        let markCount = 0;
                        let gpaSum = 0;
                        let gpaCount = 0;
                        students.forEach(st => {
                          const t = consolidationData.studentTotals[st.reg] || {};
                          if (!t.absent) {
                            const m = Number(t.overall ?? t.total);
                            if (!isNaN(m) && m > 0) { totalMarksSum += m; markCount++; }
                            const g = Number(t.gradePoint ?? t.gpa);
                            if (!isNaN(g) && g > 0) { gpaSum += g; gpaCount++; }
                          }
                        });
                        const avgGpa = gpaCount > 0 ? (gpaSum / gpaCount).toFixed(2) : '-';
                        const avgMark = markCount > 0 ? (totalMarksSum / markCount).toFixed(2) : '-';
                        return (
                          <tr className="bg-emerald-50/60 border-t-2 border-emerald-200">
                            <td className="border border-zinc-200 px-4 py-3 text-center text-sm font-bold text-emerald-700" colSpan={1 + (showAdmNoCol ? 1 : 0) + 2}>
                              Class Average ({students.length} Students)
                            </td>
                            <td className="border border-zinc-200 px-4 py-3 text-center text-xs font-bold text-emerald-700">-</td>
                            <td className="border border-zinc-200 px-4 py-3 text-center text-sm font-black text-emerald-700">{avgGpa}</td>
                            <td className="border border-zinc-200 px-4 py-3 text-center text-sm font-black text-emerald-700">{avgMark}</td>
                          </tr>
                        );
                      })()}
                      {!isEseOverall && indirectCoAverages && (
                        <tr className="bg-emerald-50/60 border-t-2 border-emerald-200">
                          <td className="border border-zinc-200 px-4 py-3 text-center text-sm font-bold text-emerald-700" colSpan={1 + (showAdmNoCol ? 1 : 0) + 1 + (showRegNoCol ? 1 : 0)}>
                            CO Average ({indirectCoAverages.totalStudents} Students)
                          </td>
                          {consolidationCoKeys.map(co => (
                            <td key={co} className="border border-zinc-200 px-4 py-3 text-center text-sm font-black text-emerald-700">{indirectCoAverages.averages[co]?.toFixed(2)}</td>
                          ))}
                        </tr>
                      )}
                    </tbody>
                  </table>
                ) : (
                  <div className="p-20 text-center">
                    <div className="bg-zinc-50 inline-block p-4 rounded-full mb-4">
                      <FileX size={32} className="text-zinc-300" />
                    </div>
                    <p className="text-zinc-400 italic font-medium">No attainment data found for this subject.</p>
                    <p className="text-xs text-zinc-300 mt-1">Please ensure marks are entered in the Mark Entry module.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Attainment Summary Section */}
            {(module === 'consolidation' || module === 'log-report') && consolidationData && consolidationView === 'final' && (
              <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-300 mt-8">
                <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex items-center gap-3">
                  <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-white">
                    <CheckCircle2 size={18} />
                  </div>
                  <h3 className="font-bold text-zinc-800 tracking-tight">CO Attainment Summary</h3>
                  {mappingCutoff && (
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">Cutoff:</span>
                      <span className="text-sm font-black text-[#120c7a]">{mappingCutoff}%</span>
                    </div>
                  )}
                </div>

                <div className="p-8">
                  {!mappingCutoff || !mappingThresholds.length ? (
                    <div className="text-center py-10">
                      <AlertCircle className="mx-auto text-amber-500 mb-3" size={32} />
                      <p className="text-zinc-600 font-medium">Cutoff or Thresholds not configured.</p>
                      <p className="text-sm text-zinc-400 mt-1">Please set them in the CO Configuration page to see attainment summary.</p>
                    </div>
                  ) : attainmentSummary ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
                      {Object.entries(attainmentSummary).map(([co, stats]) => (
                        <div key={co} className="bg-zinc-50 rounded-2xl p-5 border border-zinc-100 hover:border-blue-200 transition-all group">
                          <div className="flex justify-between items-start mb-4">
                            <span className="px-2 py-1 bg-blue-100 text-blue-600 rounded text-[10px] font-black uppercase tracking-widest">{co}</span>
                            <div className="text-right">
                              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-0.5">Attainment</p>
                              <p className="text-xl font-black text-[#120c7a]">Level {stats.attainmentLevel}</p>
                            </div>
                          </div>

                          <div className="space-y-3">
                            <div className="flex justify-between items-center text-sm">
                              <span className="text-zinc-500 font-medium">≥ {mappingCutoff}%</span>
                              <span className="font-bold text-green-600">{stats.countGreaterEqual} Students</span>
                            </div>
                            <div className="flex justify-between items-center text-sm">
                              <span className="text-zinc-500 font-medium">&lt; {mappingCutoff}%</span>
                              <span className="font-bold text-red-500">{stats.countLess} Students</span>
                            </div>
                            <div className="pt-3 border-t border-zinc-200">
                              <div className="flex justify-between items-center mb-1.5">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">Success Rate</span>
                                <span className="text-xs font-black text-blue-600">{stats.percentage}%</span>
                              </div>
                              <div className="w-full h-2 bg-zinc-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 transition-all duration-1000"
                                  style={{ width: `${stats.percentage}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            {/* Final Overall Attainment Summary (Combined Direct + Indirect) */}
            {(module === 'consolidation' || module === 'log-report') && finalOverallAttainment && consolidationView === 'final' && (
              <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-zinc-100 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-400 mt-8">
                <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex items-center gap-3">
                  <div className="w-8 h-8 bg-emerald-600 rounded-lg flex items-center justify-center text-white">
                    <CheckCircle2 size={18} />
                  </div>
                  <h3 className="font-bold text-zinc-800 tracking-tight">Final Overall CO Attainment (Direct + Indirect)</h3>
                </div>

                <div className="p-8">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
                    {Object.entries(finalOverallAttainment).map(([co, data]) => (
                      <div key={co} className="bg-emerald-50/30 rounded-2xl p-5 border border-emerald-100 hover:border-emerald-200 transition-all group">
                        <div className="flex justify-between items-start mb-4">
                          <span className="px-2 py-1 bg-emerald-100 text-emerald-600 rounded text-[10px] font-black uppercase tracking-widest">{co}</span>
                          <div className="text-right">
                            <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-0.5">Final Attainment</p>
                            <p className="text-xl font-black text-emerald-700">{data.finalLevel}</p>
                          </div>
                        </div>

                        <div className="space-y-3">
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-zinc-500 font-medium">Direct ({data.directPct}%)</span>
                            <span className="font-bold text-zinc-700">{data.directLevel} = {(Number(data.directLevel) * data.directPct / 100).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-zinc-500 font-medium">Indirect ({data.indirectPct}%)</span>
                            <span className="font-bold text-zinc-700">{data.indirectMean} = {(Number(data.indirectMean) * data.indirectPct / 100).toFixed(2)}</span>
                          </div>
                          <div className="pt-3 border-t border-emerald-100">
                            <div className="flex justify-between items-center mb-1.5">
                              <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">Weighted Score</span>
                              <span className="text-xs font-black text-emerald-600">{(Number(data.finalLevel) / 3 * 100).toFixed(0)}%</span>
                            </div>
                            <div className="w-full h-2 bg-emerald-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-600 transition-all duration-1000"
                                style={{ width: `${(Number(data.finalLevel) / 3 * 100)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Question Paper View Modal */}
        {showQPModal && selectedQP && (
          <div className="fixed inset-0 bg-black/60 z-[180] flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-3xl w-full max-w-5xl h-[90vh] flex flex-col shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
              <div className="bg-white px-6 py-4 border-b border-zinc-200 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-3">
                  <div className="bg-[#120c7a]/10 p-2.5 rounded-xl text-[#120c7a]">
                    <FileText size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-zinc-900 leading-tight">
                      {(() => {
                        if (selectedQP.exam_name) return selectedQP.exam_name;
                        const configId = selectedQP.qpaper_name;
                        return ciaConfigs[configId]?.examName || configId;
                      })()}
                    </h3>
                    <p className="text-xs text-zinc-500">{getQpSubjectDisplay(selectedQP)} • {getQpSubjectName(selectedQP)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleDownloadQP(selectedQP)}
                    className="flex items-center gap-2 bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded-xl text-sm font-bold transition-all shadow-sm"
                  >
                    <Download size={16} />
                    Download PDF
                  </button>
                  <button
                    onClick={() => { setShowQPModal(false); setModalCourseOutcomes([]); setFacultySignatureForQP(''); }}
                    className="p-2.5 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded-xl transition-all"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 bg-zinc-50">
                <style>{`
                  .qp-print-wrapper { font-family: 'Times New Roman', serif !important; font-size: 12px !important; }
                  .qp-print-wrapper table { border-collapse: collapse; width: 100%; border-color: #000 !important; }
                  .qp-print-wrapper td, .qp-print-wrapper th { border: 1px solid #000 !important; padding: 6px; font-family: 'Times New Roman', serif; font-size: 12px; }
                  .qp-print-wrapper .logo-img { max-width: 100%; width: 754px !important; height: 60px !important; object-fit: contain; }
                  .qp-print-wrapper p { margin: 0 0 5px 0; }
                `}</style>
                <div className="bg-white shadow-xl mx-auto qp-print-wrapper rounded-xl"
                  style={{ width: '210mm', minHeight: '297mm', padding: '15mm', boxSizing: 'border-box' }}>
                  <div dangerouslySetInnerHTML={{ __html: renderQuestionPaper(selectedQP) }} />
                </div>
              </div>
            </div>
          </div>
        )}

        {showLogTemplateModal && selectedInternalAssessment && (
          <div className="fixed inset-0 bg-black/60 z-[120] flex items-center justify-center p-4 backdrop-blur-md">
            <div className="bg-white rounded-3xl w-full max-w-5xl h-[92vh] flex flex-col shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
              <div className="bg-zinc-50 px-8 py-4 border-b border-zinc-100 flex justify-between items-center shrink-0 no-print">
                <div className="flex items-center gap-3">
                  <div className="bg-blue-100 p-2 rounded-xl text-blue-600">
                    <FileText size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-zinc-800 leading-tight">Internal Assessment Log Template</h3>
                    <p className="text-xs text-zinc-500">{selectedInternalAssessment.label || "Internal Assessment"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={printLogTemplate}
                    className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl text-sm font-bold transition-all shadow-sm"
                  >
                    <Download size={16} />
                    Export PDF
                  </button>
                  <button
                    onClick={() => setShowLogTemplateModal(false)}
                    className="p-2 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded-full transition-all"
                  >
                    <X size={24} />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-8 bg-zinc-100/60">
                <div id="log-print-content" className="bg-white shadow-lg mx-auto" style={{ width: "210mm", minHeight: "297mm", padding: "16mm 14mm", color: "#111", fontFamily: "Arial, sans-serif" }}>
                  <div style={{ position: "relative", minHeight: "calc(297mm - 32mm)" }}>
                    <div style={{ textAlign: "center", fontSize: "12px", fontWeight: 700, marginBottom: "12px", letterSpacing: "0.2px" }}>
                      PARTICULARS OF RESULT ANALYSIS FOR IA-I / IA-II MODEL
                    </div>

                    <div style={{ fontSize: "11px", marginBottom: "6px" }}>
                      <strong>Subject Code & Name:</strong> {extraSubject || "________________"}
                    </div>
                    <div style={{ fontSize: "11px", marginBottom: "8px" }}>
                      <strong>Minimum Pass Percentage:</strong> {passMarkPct != null ? `${passMarkPct}%` : mappingCutoff || "_____"}
                    </div>

                    <table style={{ ...logTableStyle, marginBottom: "14px" }}>
                      <thead>
                        <tr>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>Date of Exam</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>No. of Students</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>No. Present</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>No. Absent</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>No. Passed</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>No. Failed</th>
                          <th style={{ ...logCellStyle, textAlign: "left" }}>Pass %</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td style={{ ...logCellStyle, height: "28px" }}>{selectedInternalAssessmentDate}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.total || ""}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.present || ""}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.absent || ""}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.passed || ""}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.failed || ""}</td>
                          <td style={logCellStyle}>{logAnalysisResults?.passPercentage || ""}%</td>
                        </tr>
                      </tbody>
                    </table>

                    <div style={{ fontSize: "11px", fontWeight: 700, marginBottom: "5px" }}>RESULT ANALYSIS</div>
                    <table style={{ ...logTableStyle, marginBottom: "14px" }}>
                      <thead>
                        <tr>
                          <th style={{ ...logCellStyle, width: "18%" }}>Range</th>
                          <th style={logCellStyle}>0% to 24%</th>
                          <th style={logCellStyle}>25% to 49%</th>
                          <th style={logCellStyle}>50% to 59%</th>
                          <th style={logCellStyle}>60% to 74%</th>
                          <th style={logCellStyle}>75% to 90%</th>
                          <th style={logCellStyle}>91% to 100%</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td style={logCellStyle}>Total No. of Students</td>
                          <td style={{ ...logCellStyle, height: "26px", textAlign: "center" }}>{logAnalysisResults?.ranges?.r0_24?.count || ""}</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>{logAnalysisResults?.ranges?.r25_49?.count || ""}</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>{logAnalysisResults?.ranges?.r50_59?.count || ""}</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>{logAnalysisResults?.ranges?.r60_74?.count || ""}</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>{logAnalysisResults?.ranges?.r75_90?.count || ""}</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>{logAnalysisResults?.ranges?.r91_100?.count || ""}</td>
                        </tr>
                        <tr>
                          <td style={logCellStyle}>Reg No. of Students</td>
                          <td style={{ ...logCellStyle, height: "56px", fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r0_24?.regs.join(', ') || ""}</td>
                          <td style={{ ...logCellStyle, fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r25_49?.regs.join(', ') || ""}</td>
                          <td style={{ ...logCellStyle, fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r50_59?.regs.join(', ') || ""}</td>
                          <td style={{ ...logCellStyle, fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r60_74?.regs.join(', ') || ""}</td>
                          <td style={{ ...logCellStyle, fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r75_90?.regs.join(', ') || ""}</td>
                          <td style={{ ...logCellStyle, fontSize: "8px", verticalAlign: "top", wordBreak: "break-all" }}>{logAnalysisResults?.ranges?.r91_100?.regs.join(', ') || ""}</td>
                        </tr>
                      </tbody>
                    </table>

                    <div style={{ fontSize: "11px", fontWeight: 700, marginBottom: "5px" }}>DETAILS OF ABSENTEES</div>
                    <table style={{ ...logTableStyle, marginBottom: "14px" }}>
                      <thead>
                        <tr>
                          <th style={{ ...logCellStyle, width: "12%" }}>S.No</th>
                          <th style={{ ...logCellStyle, width: "33%" }}>Reg.No. of Student</th>
                          <th style={logCellStyle}>Name of Student</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(logAnalysisResults?.absentees || []).map((s, idx) => (
                          <tr key={s.reg || idx}>
                            <td style={{ ...logCellStyle, height: "22px", textAlign: "center" }}>{idx + 1}</td>
                            <td style={logCellStyle}>{s.reg}</td>
                            <td style={logCellStyle}>{s.name}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <table style={{ ...logTableStyle, marginTop: "18px", position: 'absolute', bottom: '16mm', left: 0, right: 0, width: '100%', tableLayout: 'fixed' }}>
                      <tbody>
                        <tr>
                          <td style={{ ...logCellStyle, height: "34px", width: "33.33%", textAlign: "center" }}></td>
                          <td style={{ ...logCellStyle, width: "33.33%", textAlign: "center" }}></td>
                          <td style={{ ...logCellStyle, width: "33.33%", textAlign: "center" }}></td>
                        </tr>
                        <tr>
                          <td style={{ ...logCellStyle, textAlign: "center", whiteSpace: "nowrap" }}>Signature of the Faculty Member</td>
                          <td style={{ ...logCellStyle, textAlign: "center", whiteSpace: "nowrap" }}>Signature of the HOD</td>
                          <td style={{ ...logCellStyle, textAlign: "center", whiteSpace: "nowrap" }}>Signature of the Principal</td>
                        </tr>
                        <tr>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>Date:</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>Date:</td>
                          <td style={{ ...logCellStyle, textAlign: "center" }}>Date:</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Success Toast */}
        {showSuccess && (
          <div className="fixed top-20 left-1/2 -translate-x-1/2 flex items-center gap-3 bg-slate-900 text-white px-6 py-4 rounded-2xl shadow-2xl animate-in fade-in slide-in-from-top-4 z-[1000]">
            <div className="bg-green-500 p-1 rounded-full">
              <CheckCircle2 size={18} />
            </div>
            <span className="font-semibold">{successMessage}</span>
          </div>
        )}
        {/* Remove Student Modal */}
        {removeStudentModal.show && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[1000]">
            <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl">
              <h3 className="text-xl font-bold text-slate-800 mb-4">Remove Student</h3>
              <p className="text-sm text-slate-600 mb-4">
                You are about to remove <strong>{students[removeStudentModal.index]?.name}</strong> ({students[removeStudentModal.index]?.reg}).
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Reason for removal</label>
                  <textarea
                    value={removeStudentModal.reason}
                    onChange={(e) => setRemoveStudentModal({ ...removeStudentModal, reason: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg p-2 focus:ring-2 focus:ring-red-500 outline-none"
                    rows="3"
                    placeholder="Why are you removing this student?"
                  ></textarea>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Type register number to confirm</label>
                  <input
                    type="text"
                    value={removeStudentModal.confirmReg}
                    onChange={(e) => setRemoveStudentModal({ ...removeStudentModal, confirmReg: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg p-2 focus:ring-2 focus:ring-red-500 outline-none"
                    placeholder={students[removeStudentModal.index]?.reg}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 mt-6">
                <button
                  onClick={() => setRemoveStudentModal({ show: false, index: null, reason: '', confirmReg: '' })}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmRemoveRow}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors font-medium"
                >
                  Delete Student
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal UI */}
        {modal.show && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="p-6">
                <h3 className="text-xl font-bold text-zinc-800 mb-2">{modal.title}</h3>
                <p className="text-zinc-600">{modal.message}</p>
              </div>
              <div className="bg-zinc-50 px-6 py-4 flex justify-end gap-3">
                {modal.type === 'confirm' && (
                  <button
                    className="px-4 py-2 text-zinc-600 font-semibold hover:bg-zinc-100 rounded-xl transition-colors"
                    onClick={() => setModal({ ...modal, show: false })}
                  >
                    Cancel
                  </button>
                )}
                <button
                  className="px-6 py-2 bg-[#120c7a] text-white font-semibold rounded-xl hover:bg-opacity-90 transition-all shadow-lg shadow-blue-900/20"
                  onClick={async () => {
                    if (modal.onConfirm) {
                      await modal.onConfirm();
                    }
                    setModal({ ...modal, show: false });
                  }}
                >
                  {modal.type === 'confirm' ? 'Confirm' : 'OK'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}