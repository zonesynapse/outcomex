import { useState, useEffect, useMemo, useCallback } from "react";
import { auth, db } from "../firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import Layout from "../components/Layout";
import { formatProgDisplay, formatProgrammeKey, sanitizeKey as sharedSanitizeKey } from "../lib/utils";
import { useRegulations } from "../hooks/useRegulations";
import {
  ClipboardList,
  Plus,
  Trash2,
  Copy,
  ArrowUp,
  ArrowDown,
  Star,
  CheckSquare,
  CircleDot,
  AlignLeft,
  Type,
  Target,
  MessageSquareHeart,
  Send,
  Eye,
  BarChart3,
  Users,
  Lock,
  Unlock,
  ArrowLeft,
  Calendar,
  BookOpen,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  Search,
  ShieldCheck,
  Layers,
  X,
} from "lucide-react";

const sanitizeKey = (key) => {
  if (!key) return "";
  return String(key).replace(/[.#$[\]/ ]/g, "_");
};

const sanitizeKeyStrict = (key) => {
  if (!key) return "";
  return String(key).replace(/[.#$[\]/ ]+/g, "_").replace(/^_+|_+$/g, "");
};

const normClean = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

const QUESTION_TYPES = [
  { id: "short_para", label: "Short Answer", icon: Type, desc: "Single-line text response" },
  { id: "long_para", label: "Long Paragraph", icon: AlignLeft, desc: "Multi-line detailed response" },
  { id: "rating", label: "Star Rating (1–5)", icon: Star, desc: "5-star rating scale" },
  { id: "single_ans", label: "Single Answer", icon: CircleDot, desc: "Multiple choice (pick one)" },
  { id: "multiple_ans", label: "Multiple Answer", icon: CheckSquare, desc: "Checkboxes (pick many)" },
];

const CO_SCALE_LABELS = [
  { value: 0, label: "0 - Not Attained", color: "bg-rose-50 text-rose-700 border-rose-200" },
  { value: 1, label: "1 - Low", color: "bg-amber-50 text-amber-700 border-amber-200" },
  { value: 2, label: "2 - Moderate", color: "bg-sky-50 text-sky-700 border-sky-200" },
  { value: 3, label: "3 - High", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
];

const createEmptyQuestion = (idx = 1) => ({
  id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  text: "",
  type: "short_para",
  options: ["Option 1", "Option 2"],
  required: true,
  order: idx,
});

export default function Survey() {
  const [currentUid, setCurrentUid] = useState(null);
  const [facultyProfile, setFacultyProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const { getRegulationForBatch } = useRegulations();

  // Semester Config & Allocated Subjects
  const [semesterConfigs, setSemesterConfigs] = useState([]);
  const [ciaConfigs, setCiaConfigs] = useState([]);
  const [assignedGroups, setAssignedGroups] = useState([]);
  const [allSyllabusDocs, setAllSyllabusDocs] = useState([]);
  const [allCoursesMap, setAllCoursesMap] = useState({});
  const [semesterScope, setSemesterScope] = useState("active"); // "active" | "all"

  // Surveys & Responses
  const [surveys, setSurveys] = useState([]);
  const [surveysLoading, setSurveysLoading] = useState(true);

  // Navigation / Mode state
  const [viewMode, setViewMode] = useState("home"); // "home" | "builder" | "responses"

  // Builder State
  const [builderSubject, setBuilderSubject] = useState(null);
  const [linkedExamName, setLinkedExamName] = useState("");
  const [surveyTitle, setSurveyTitle] = useState("");
  const [surveyDescription, setSurveyDescription] = useState("");
  const [selectedSections, setSelectedSections] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [activeQuestionId, setActiveQuestionId] = useState(null);
  const [loadingCOs, setLoadingCOs] = useState(false);
  const [coError, setCoError] = useState("");
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [publishing, setPublishing] = useState(false);

  // Responses Viewer State
  const [selectedSurvey, setSelectedSurvey] = useState(null);
  const [responses, setResponses] = useState([]);
  const [responsesLoading, setResponsesLoading] = useState(false);
  const [coSearch, setCoSearch] = useState("");
  const [coSectionFilter, setCoSectionFilter] = useState("all");

  // Toast notification
  const [toast, setToast] = useState(null);
  const showToast = useCallback((msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // 1. Auth & User Profile
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setCurrentUid(user.uid);
        try {
          const uSnap = await getDoc(doc(db, "users", user.uid));
          if (uSnap.exists()) {
            setFacultyProfile(uSnap.data());
          }
        } catch (err) {
          console.error("Failed to fetch faculty profile:", err);
        }
      } else {
        setCurrentUid(null);
        setFacultyProfile(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // 2. Semester Configs & CIA Configs (for Indirect Assessment exam mapping)
  useEffect(() => {
    const unsubSem = onSnapshot(collection(db, "semester_config"), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setSemesterConfigs(list);
    });
    const unsubCia = onSnapshot(collection(db, "cia_configs"), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setCiaConfigs(list);
    });
    return () => {
      unsubSem();
      unsubCia();
    };
  }, []);

  // 3. Syllabus & Courses metadata for resolving Subject Names
  useEffect(() => {
    const unsubSyl = onSnapshot(collection(db, "syllabus_data"), (snap) => {
      setAllSyllabusDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubCourses = onSnapshot(collection(db, "courses"), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        const code = String(data.code || data.courseCode || "").trim().toUpperCase();
        if (code) {
          map[code] = data;
        }
      });
      setAllCoursesMap(map);
    });
    return () => {
      unsubSyl();
      unsubCourses();
    };
  }, []);

  // 4. Subject Assignments for current faculty
  useEffect(() => {
    if (!currentUid) return;
    const unsub = onSnapshot(collection(db, "subject_assignments"), (snapshot) => {
      const groups = {};
      snapshot.forEach((docSnap) => {
        const idParts = docSnap.id.split("_");
        if (idParts.length < 5) return;

        let sectionExtracted = "";
        let semKey = idParts.pop();
        if (!/^\d+$/.test(semKey) && idParts.length >= 5) {
          sectionExtracted = semKey;
          semKey = idParts.pop();
        }
        const ayKey = idParts.pop();
        const batchKey = idParts.pop();
        let progKeyExtracted = idParts[0];
        let deptStartIdx = 1;
        if (["B", "M"].includes(idParts[0]) && ["E", "Tech", "Sc", "Com"].includes(idParts[1])) {
          progKeyExtracted = `${idParts[0]}_${idParts[1]}`;
          deptStartIdx = 2;
        }
        let deptKey = idParts.slice(deptStartIdx).join("_");
        if (deptKey.startsWith("_")) deptKey = deptKey.slice(1);

        const facultyData = docSnap.data();
        const codes = facultyData?.[currentUid];
        if (!Array.isArray(codes) || codes.length === 0) return;

        const groupKey = `${progKeyExtracted}|||${deptKey}|||${batchKey}|||${ayKey}|||${semKey}`;
        if (!groups[groupKey]) {
          groups[groupKey] = {
            progKey: progKeyExtracted,
            department: deptKey,
            batch: batchKey,
            academicYear: ayKey,
            semester: semKey,
            sections: [],
            codes: [],
          };
        }
        if (sectionExtracted && !groups[groupKey].sections.includes(sectionExtracted)) {
          groups[groupKey].sections.push(sectionExtracted);
        }
        codes.forEach((c) => {
          if (!groups[groupKey].codes.includes(c)) groups[groupKey].codes.push(c);
        });
      });

      const list = Object.values(groups).sort((a, b) => {
        const as = parseInt(a.semester, 10) || 0;
        const bs = parseInt(b.semester, 10) || 0;
        return as - bs;
      });
      setAssignedGroups(list);
    });
    return () => unsub();
  }, [currentUid]);

  // 5. Surveys created by current faculty
  useEffect(() => {
    if (!currentUid) return;
    setSurveysLoading(true);
    const q = query(collection(db, "surveys"), where("createdBy", "==", currentUid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((s) => s.surveyType === "co")
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() || 0;
            const tb = b.createdAt?.toMillis?.() || 0;
            return tb - ta;
          });
        setSurveys(list);
        setSurveysLoading(false);
      },
      (err) => {
        console.error("Error loading surveys:", err);
        setSurveysLoading(false);
      }
    );
    return () => unsub();
  }, [currentUid]);

  // Active Semester Ranges (matching today)
  const activeSemesters = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return semesterConfigs.filter((cfg) => {
      if (!cfg.startDate || !cfg.endDate) return false;
      const start = new Date(cfg.startDate + "T00:00:00");
      const end = new Date(cfg.endDate + "T00:00:00");
      return today >= start && today <= end;
    });
  }, [semesterConfigs]);

  // Filter assignedGroups by Active Semester Range
  const semesterFilteredGroups = useMemo(() => {
    if (semesterScope === "all" || activeSemesters.length === 0) {
      return assignedGroups;
    }
    return assignedGroups.filter((g) =>
      activeSemesters.some((as) => {
        if (as.programme) {
          const cfgProg = normClean(as.programme);
          const groupProg = normClean(g.progKey);
          const progMatch =
            cfgProg === groupProg ||
            cfgProg.includes(groupProg) ||
            groupProg.includes(cfgProg) ||
            (cfgProg === "ug" && (groupProg.includes("be") || groupProg.includes("btech"))) ||
            (groupProg === "ug" && (cfgProg.includes("be") || cfgProg.includes("btech")));
          if (!progMatch) return false;
        }
        if (as.academicYear) {
          const cfgAy = normClean(as.academicYear);
          const groupAy = normClean(g.academicYear);
          if (!(cfgAy === groupAy || cfgAy.includes(groupAy) || groupAy.includes(cfgAy))) {
            return false;
          }
        }
        const configBatches = Array.isArray(as.batch) ? as.batch : as.batch ? [as.batch] : [];
        if (configBatches.length > 0) {
          const groupBatch = normClean(g.batch);
          const batchMatch = configBatches.some((b) => {
            const cb = normClean(b);
            return cb === groupBatch || cb.includes(groupBatch) || groupBatch.includes(cb);
          });
          if (!batchMatch) return false;
        }
        const semNum = parseInt(String(g.semester).match(/\d+/)?.[0] || "", 10);
        if (isNaN(semNum)) return true;
        const isGroupOdd = semNum % 2 !== 0;
        const isConfigOdd = String(as.semesterType || "Odd").toLowerCase() === "odd";
        return isGroupOdd === isConfigOdd;
      })
    );
  }, [assignedGroups, activeSemesters, semesterScope]);

  // Resolve Subject Name & Regulation from batch_regulations, syllabus_data, & courses
  const resolveSubjectMeta = useCallback(
    (code, group) => {
      const upperCode = String(code || "").trim().toUpperCase();
      let title = allCoursesMap[upperCode]?.name || allCoursesMap[upperCode]?.title || "";
      const progFormatted = formatProgrammeKey(group.progKey) || group.progKey;
      let regulation =
        getRegulationForBatch(progFormatted, group.batch) ||
        getRegulationForBatch(group.progKey, group.batch) ||
        "";

      for (const sDoc of allSyllabusDocs) {
        const sProg = normClean(sDoc.programme || sDoc.id.split("_")[0]);
        const gProg = normClean(group.progKey);
        const sDept = normClean(sDoc.department || "");
        const gDept = normClean(group.department);

        const semNum = String(group.semester).match(/\d+/)?.[0] || group.semester;
        const semList = sDoc.semesters?.[semNum] || sDoc[semNum] || [];
        if (Array.isArray(semList)) {
          const found = semList.find(
            (sub) => String(sub.code || sub.courseCode || "").trim().toUpperCase() === upperCode
          );
          if (found) {
            if (!title) title = found.name || found.title || found.courseName || "";
            if (!regulation && sDoc.regulation) regulation = sDoc.regulation;
            if (sProg && gProg && sDept && gDept && sDept === gDept) break;
          }
        }
      }

      if (!regulation) {
        regulation = allCoursesMap[upperCode]?.regulation || "AU - R2021";
      }

      return {
        code: upperCode,
        name: title || upperCode,
        regulation,
      };
    },
    [allCoursesMap, allSyllabusDocs, getRegulationForBatch]
  );

  // Flatten allocated subjects for clean card rendering
  const allocatedSubjects = useMemo(() => {
    const items = [];
    semesterFilteredGroups.forEach((g) => {
      g.codes.forEach((code) => {
        const meta = resolveSubjectMeta(code, g);
        items.push({
          key: `${g.progKey}_${g.department}_${g.batch}_${g.academicYear}_${g.semester}_${meta.code}`,
          ...g,
          subjectCode: meta.code,
          subjectName: meta.name,
          regulation: meta.regulation,
        });
      });
    });
    return items;
  }, [semesterFilteredGroups, resolveSubjectMeta]);

  // Fetch COs for CO Survey Builder (matching COConfiguration.jsx & CourseBank.jsx based on regulation)
  const fetchSubjectCOs = async (subjectItem) => {
    setLoadingCOs(true);
    setCoError("");
    try {
      const progFormatted = formatProgrammeKey(subjectItem.progKey) || subjectItem.progKey;
      const progKey = sanitizeKey(progFormatted);
      const deptKey = sanitizeKey(subjectItem.department);
      const regStr = subjectItem.regulation || getRegulationForBatch(progFormatted, subjectItem.batch) || "AU - R2021";
      const regKey = sanitizeKey(regStr);
      const subjKey = sanitizeKey(subjectItem.subjectCode);
      const ayKey = sanitizeKey(subjectItem.academicYear);

      const normProg = sharedSanitizeKey(progFormatted);
      const normDept = sharedSanitizeKey(subjectItem.department);
      const normReg = sharedSanitizeKey(regStr);
      const normSub = sharedSanitizeKey(subjectItem.subjectCode);

      let fetchedCOs = [];

      const parseCoEntries = (data) =>
        Object.entries(data || {})
          .filter(([k]) => k.toUpperCase().startsWith("CO"))
          .map(([code, val]) => ({
            code: code.toUpperCase(),
            description: typeof val === "object" && val !== null ? val.description || "" : String(val || ""),
          }))
          .sort(
            (a, b) =>
              (parseInt(a.code.replace(/\D/g, ""), 10) || 0) -
              (parseInt(b.code.replace(/\D/g, ""), 10) || 0)
          );

      const isPlaceholder = (list) =>
        list.length > 0 &&
        list.every((co) => {
          const d = (co.description || "").trim();
          return !d || d.toUpperCase() === co.code.toUpperCase();
        });

      // Level 1: primary course_outcomes doc (exact COConfiguration key)
      const primaryCoKeys = [
        `${deptKey}_${regKey}_${subjKey}_${ayKey}`,
        `${normDept}_${normReg}_${normSub}_${sharedSanitizeKey(subjectItem.academicYear)}`,
        `${deptKey}_${regKey}_${subjKey}`,
        `${normDept}_${normReg}_${normSub}`,
        `${deptKey}_${subjKey}_${ayKey}`,
        `${regKey}_${subjKey}`,
        `${subjKey}`,
      ];
      for (const key of primaryCoKeys) {
        try {
          const snap = await getDoc(doc(db, "course_outcomes", key));
          if (snap.exists()) {
            const parsed = parseCoEntries(snap.data());
            if (parsed.length > 0) {
              fetchedCOs = parsed;
              if (!isPlaceholder(parsed)) break;
            }
          }
        } catch (_) {}
      }

      // Level 2: Course Bank (courses collection) exact candidate keys matching COConfiguration.jsx
      if (fetchedCOs.length === 0 || isPlaceholder(fetchedCOs)) {
        const fbDeptStrict = sanitizeKeyStrict(subjectItem.department);
        const fbSubjStrict = sanitizeKeyStrict(subjectItem.subjectCode);
        const fbRegStrict = sanitizeKeyStrict(regStr);
        const candidates = [
          `${progKey}_${deptKey}_${regKey}_${subjKey}`,
          `${progKey}_Overall_${regKey}_${subjKey}`,
          `${normProg}_${normDept}_${normReg}_${normSub}`,
          `${normProg}_Overall_${normReg}_${normSub}`,
          `${progKey}_${fbDeptStrict}_${fbRegStrict}_${fbSubjStrict}`,
          `${progKey}_Overall_${fbRegStrict}_${fbSubjStrict}`,
          `${normProg}_${normDept}_${normSub}`,
          `${normProg}_Overall_${normSub}`,
          `${normProg}_${deptKey}_${normSub}`,
          `${normProg}_${subjectItem.department}_${normSub}`,
        ];
        for (const key of candidates) {
          try {
            const cSnap = await getDoc(doc(db, "courses", key));
            if (cSnap.exists()) {
              const bd = cSnap.data();
              if (Array.isArray(bd.co) && bd.co.length > 0) {
                fetchedCOs = bd.co
                  .map((c) => ({
                    code: String(c.id || c.code || "").toUpperCase(),
                    description: c.description || "",
                  }))
                  .sort(
                    (a, b) =>
                      (parseInt(a.code.replace(/\D/g, ""), 10) || 0) -
                      (parseInt(b.code.replace(/\D/g, ""), 10) || 0)
                  );
                break;
              }
            }
          } catch (_) {}
        }
      }

      // Level 3: Collection scan fallback on course_outcomes & courses (handles regulation/key variations)
      if (fetchedCOs.length === 0 || isPlaceholder(fetchedCOs)) {
        const targetSubClean = normClean(subjectItem.subjectCode);
        const targetRegClean = normClean(regStr);
        const targetDeptClean = normClean(subjectItem.department);

        try {
          const coSnapAll = await getDocs(collection(db, "course_outcomes"));
          let bestCo = null;
          let bestScore = -1;
          coSnapAll.forEach((d) => {
            const idClean = normClean(d.id);
            if (!idClean.includes(targetSubClean)) return;
            const parsed = parseCoEntries(d.data());
            if (parsed.length === 0) return;
            let score = 1;
            if (targetRegClean && idClean.includes(targetRegClean)) score += 4;
            if (targetDeptClean && idClean.includes(targetDeptClean)) score += 2;
            if (!isPlaceholder(parsed)) score += 2;
            if (score > bestScore) {
              bestScore = score;
              bestCo = parsed;
            }
          });
          if (bestCo && bestCo.length > 0) {
            fetchedCOs = bestCo;
          }
        } catch (_) {}
      }

      if (fetchedCOs.length === 0 || isPlaceholder(fetchedCOs)) {
        const targetSubClean = normClean(subjectItem.subjectCode);
        const targetRegClean = normClean(regStr);
        const targetDeptClean = normClean(subjectItem.department);

        try {
          const coursesSnap = await getDocs(collection(db, "courses"));
          let matchedCourse = null;
          let bestScore = -1;

          coursesSnap.forEach((d) => {
            const docData = d.data() || {};
            const checkCourseObj = (cObj, hintId = "") => {
              if (!cObj || !Array.isArray(cObj.co) || cObj.co.length === 0) return;
              const codeClean = normClean(cObj.code || cObj.courseCode || hintId);
              if (!codeClean || (codeClean !== targetSubClean && !codeClean.startsWith(targetSubClean))) {
                return;
              }
              const regClean = normClean(cObj.regulation || hintId);
              const deptClean = normClean(cObj.department || hintId);
              let score = 1;
              if (targetRegClean && regClean.includes(targetRegClean)) score += 5;
              if (targetDeptClean && deptClean.includes(targetDeptClean)) score += 2;
              if (score > bestScore) {
                bestScore = score;
                matchedCourse = cObj;
              }
            };

            if (docData.code || docData.programme || Array.isArray(docData.co)) {
              checkCourseObj(docData, d.id);
            } else {
              // RTDB nested structure
              Object.values(docData).forEach((deptObj) => {
                if (!deptObj || typeof deptObj !== "object") return;
                Object.entries(deptObj).forEach(([rKey, regObj]) => {
                  if (!regObj || typeof regObj !== "object") return;
                  Object.entries(regObj).forEach(([cCode, courseObj]) => {
                    if (courseObj && typeof courseObj === "object") {
                      checkCourseObj(courseObj, `${rKey}_${cCode}`);
                    }
                  });
                });
              });
            }
          });

          if (matchedCourse?.co?.length > 0) {
            fetchedCOs = matchedCourse.co
              .map((c) => ({
                code: String(c.id || c.code || "").toUpperCase(),
                description: c.description || "",
              }))
              .sort(
                (a, b) =>
                  (parseInt(a.code.replace(/\D/g, ""), 10) || 0) -
                  (parseInt(b.code.replace(/\D/g, ""), 10) || 0)
              );
          }
        } catch (_) {}
      }

      if (fetchedCOs.length === 0) {
        setCoError(
          `No Course Outcomes (COs) found for ${subjectItem.subjectCode} (Regulation: ${regStr}). Please configure COs in CO Configuration or Course Bank first.`
        );
        setQuestions([]);
      } else {
        const coQuestions = fetchedCOs.map((co, idx) => ({
          id: `co_${co.code}_${idx}`,
          coCode: co.code,
          coDescription: co.description,
          text: co.description
            ? `Rate your attainment & understanding of ${co.code}: ${co.description}`
            : `Rate your attainment & understanding of ${co.code}`,
          type: "co_rating",
          minScale: 0,
          maxScale: 3,
          required: true,
          order: idx + 1,
        }));
        setQuestions(coQuestions);
        setActiveQuestionId(coQuestions[0]?.id || null);
      }
    } catch (err) {
      console.error("Error fetching COs:", err);
      setCoError("Failed to load Course Outcomes for this subject.");
      setQuestions([]);
    } finally {
      setLoadingCOs(false);
    }
  };

  // Indirect Assessment Exams configured in CIA Configuration (for CO Survey -> MarkEntry linking)
  const indirectAssessmentExams = useMemo(() => {
    const indirects = ciaConfigs.filter((c) => Boolean(c.isIndirectAssessment) && c.examName);
    if (!builderSubject?.regulation) return indirects;
    const regClean = normClean(builderSubject.regulation);
    const matchingReg = indirects.filter((c) => !c.regulation || normClean(c.regulation) === regClean);
    return matchingReg.length > 0 ? matchingReg : indirects;
  }, [ciaConfigs, builderSubject]);

  // Start CO Survey Builder for chosen subject
  const handleStartBuilder = async (subjectItem) => {
    setBuilderSubject(subjectItem);
    setSelectedSections(subjectItem.sections?.length ? [...subjectItem.sections] : []);
    setCoError("");

    const regClean = normClean(subjectItem.regulation);
    const matchingIndirect = ciaConfigs.filter(
      (c) =>
        Boolean(c.isIndirectAssessment) &&
        c.examName &&
        (!c.regulation || !regClean || normClean(c.regulation) === regClean)
    );
    setLinkedExamName(matchingIndirect[0]?.examName || "");
    setSurveyTitle(`${subjectItem.subjectCode} - Course Exit / CO Attainment Survey`);
    setSurveyDescription(
      `Rate your level of attainment for each Course Outcome (0 = Not Attained, 1 = Low, 2 = Moderate, 3 = High).`
    );
    setQuestions([]);
    setViewMode("builder");
    await fetchSubjectCOs(subjectItem);
  };

  // Feedback Builder Question Operations
  const addFeedbackQuestion = () => {
    const newQ = createEmptyQuestion(questions.length + 1);
    setQuestions((prev) => [...prev, newQ]);
    setActiveQuestionId(newQ.id);
  };

  const updateQuestion = (id, patch) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const duplicateQuestion = (idx) => {
    const src = questions[idx];
    const clone = {
      ...src,
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      options: src.options ? [...src.options] : [],
    };
    const next = [...questions];
    next.splice(idx + 1, 0, clone);
    setQuestions(next);
    setActiveQuestionId(clone.id);
  };

  const removeQuestion = (id) => {
    if (questions.length <= 1) {
      showToast("A feedback survey must have at least 1 question.", "error");
      return;
    }
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const moveQuestion = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    [next[idx], next[target]] = [next[target], next[idx]];
    setQuestions(next);
  };

  const addOption = (qId) => {
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? { ...q, options: [...(q.options || []), `Option ${(q.options?.length || 0) + 1}`] }
          : q
      )
    );
  };

  const updateOption = (qId, optIdx, val) => {
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? { ...q, options: q.options.map((o, i) => (i === optIdx ? val : o)) }
          : q
      )
    );
  };

  const removeOption = (qId, optIdx) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        if ((q.options?.length || 0) <= 2) {
          showToast("Choice questions need at least 2 options.", "error");
          return q;
        }
        return { ...q, options: q.options.filter((_, i) => i !== optIdx) };
      })
    );
  };

  // Publish Survey
  const handlePublishSurvey = async () => {
    if (!surveyTitle.trim()) {
      showToast("Please enter a survey title.", "error");
      return;
    }
    if (questions.length === 0) {
      showToast("Cannot publish an empty survey.", "error");
      return;
    }
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.text.trim()) {
        showToast(`Question ${i + 1} cannot be empty.`, "error");
        setActiveQuestionId(q.id);
        return;
      }
      if ((q.type === "single_ans" || q.type === "multiple_ans") && (!q.options || q.options.some((o) => !o.trim()))) {
        showToast(`All options in Question ${i + 1} must have text.`, "error");
        setActiveQuestionId(q.id);
        return;
      }
    }

    setPublishing(true);
    try {
      const payload = {
        title: surveyTitle.trim(),
        description: surveyDescription.trim(),
        surveyType: "co",
        isAnonymous: false,
        isActive: true,
        createdBy: currentUid,
        createdByName: facultyProfile?.name || facultyProfile?.displayName || facultyProfile?.email || "Faculty",
        subjectCode: builderSubject.subjectCode,
        subjectName: builderSubject.subjectName,
        progKey: builderSubject.progKey,
        department: builderSubject.department,
        batch: builderSubject.batch,
        academicYear: builderSubject.academicYear,
        semester: builderSubject.semester,
        sections: selectedSections,
        regulation: builderSubject.regulation || "AU - R2021",
        linkedExamName: linkedExamName.trim(),
        questions: questions.map((q, idx) => ({
          ...q,
          order: idx + 1,
          options: q.type === "single_ans" || q.type === "multiple_ans" ? q.options.map((o) => o.trim()) : [],
        })),
        responseCount: 0,
        createdAt: serverTimestamp(),
      };

      await addDoc(collection(db, "surveys"), payload);
      showToast("CO Survey published to students successfully!");
      setViewMode("home");
    } catch (err) {
      console.error("Failed to publish survey:", err);
      showToast("Failed to publish survey. Please try again.", "error");
    } finally {
      setPublishing(false);
    }
  };

  // Toggle Survey Active/Closed
  const handleToggleActive = async (survey) => {
    try {
      await updateDoc(doc(db, "surveys", survey.id), { isActive: !survey.isActive });
      showToast(survey.isActive ? "Survey closed for new responses." : "Survey reopened for responses.");
    } catch (err) {
      console.error("Toggle error:", err);
      showToast("Failed to update survey status.", "error");
    }
  };

  // Delete Survey
  const handleDeleteSurvey = async (survey) => {
    if (!window.confirm(`Delete "${survey.title}"? This cannot be undone.`)) return;
    try {
      await deleteDoc(doc(db, "surveys", survey.id));
      showToast("Survey deleted.");
      if (selectedSurvey?.id === survey.id) {
        setViewMode("home");
        setSelectedSurvey(null);
      }
    } catch (err) {
      console.error("Delete error:", err);
      showToast("Failed to delete survey.", "error");
    }
  };

  // Open Responses View
  const handleOpenResponses = async (survey) => {
    setSelectedSurvey(survey);
    setViewMode("responses");
    setCoSearch("");
    setCoSectionFilter("all");
    setResponsesLoading(true);
    try {
      const q = query(collection(db, "survey_responses"), where("surveyId", "==", survey.id));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => {
          const data = d.data();
          // Strict privacy enforcement: for feedback surveys, strip any student fields if ever present
          if (survey.surveyType === "feedback") {
            return {
              id: d.id,
              answers: data.answers || {},
              submittedAt: data.submittedAt || null,
            };
          }
          return { id: d.id, ...data };
        })
        .sort((a, b) => {
          const ta = a.submittedAt?.toMillis?.() || 0;
          const tb = b.submittedAt?.toMillis?.() || 0;
          return tb - ta;
        });
      setResponses(list);
    } catch (err) {
      console.error("Error loading responses:", err);
      showToast("Failed to load responses.", "error");
    } finally {
      setResponsesLoading(false);
    }
  };

  // Export CO Survey Marks to CSV
  const handleExportCoCsv = () => {
    if (!selectedSurvey || selectedSurvey.surveyType !== "co" || responses.length === 0) return;
    const qs = selectedSurvey.questions || [];
    const headers = [
      "S.No",
      "Register No",
      "Student Name",
      "Section",
      ...qs.map((q, i) => q.coCode || `CO${i + 1}`),
      "Average (0-3)",
    ];
    const rows = responses.map((r, idx) => {
      const vals = qs.map((q) => {
        const v = r.answers?.[q.id];
        return v !== undefined && v !== null && v !== "" ? Number(v) : 0;
      });
      const avg = vals.length ? (vals.reduce((s, x) => s + x, 0) / vals.length).toFixed(2) : "0.00";
      return [
        idx + 1,
        `"${r.regNo || ""}"`,
        `"${r.studentName || ""}"`,
        `"${r.section || "-"}"`,
        ...vals,
        avg,
      ].join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedSurvey.subjectCode}_CO_Survey_Marks.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredSurveys = surveys;

  const totalResponsesCount = useMemo(
    () => surveys.reduce((sum, s) => sum + (Number(s.responseCount) || 0), 0),
    [surveys]
  );

  // CO Survey Computed Analytics
  const coStats = useMemo(() => {
    if (!selectedSurvey || selectedSurvey.surveyType !== "co") return null;
    const qs = selectedSurvey.questions || [];
    const perCo = qs.map((q, i) => {
      const vals = responses
        .map((r) => r.answers?.[q.id])
        .filter((v) => v !== undefined && v !== null && v !== "")
        .map(Number);
      const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
      return {
        id: q.id,
        code: q.coCode || `CO${i + 1}`,
        description: q.coDescription || q.text,
        avg: Number(avg.toFixed(2)),
        pct: Math.round((avg / 3) * 100),
        count: vals.length,
      };
    });
    const overallAvg = perCo.length
      ? (perCo.reduce((s, c) => s + c.avg, 0) / perCo.length).toFixed(2)
      : "0.00";
    return { perCo, overallAvg };
  }, [selectedSurvey, responses]);

  const filteredCoResponses = useMemo(() => {
    if (!selectedSurvey || selectedSurvey.surveyType !== "co") return [];
    return responses.filter((r) => {
      if (coSectionFilter !== "all" && (r.section || "") !== coSectionFilter) return false;
      if (coSearch.trim()) {
        const q = coSearch.trim().toLowerCase();
        const name = String(r.studentName || "").toLowerCase();
        const reg = String(r.regNo || "").toLowerCase();
        return name.includes(q) || reg.includes(q);
      }
      return true;
    });
  }, [selectedSurvey, responses, coSearch, coSectionFilter]);

  if (loading) {
    return (
      <Layout title="Survey">
        <div className="flex h-[70vh] items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-indigo-600" />
        </div>
      </Layout>
    );
  }

  return (
    <Layout title="Survey">
      <div className="w-full p-4 md:p-8 space-y-6">
        {/* Toast */}
        {toast && (
          <div
            className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl border backdrop-blur-md transition-all ${
              toast.type === "error"
                ? "bg-rose-950/90 text-rose-100 border-rose-500/40"
                : "bg-slate-900/95 text-white border-emerald-500/40"
            }`}
          >
            {toast.type === "error" ? (
              <AlertCircle className="h-5 w-5 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
            )}
            <span>{toast.msg}</span>
          </div>
        )}

        {/* ==================== VIEW 1: HOME (SUBJECTS + POSTED SURVEYS) ==================== */}
        {viewMode === "home" && (
          <>
            {/* Hero Header */}
            <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#120c7a] via-[#1e1b99] to-[#312e81] p-6 sm:p-8 text-white shadow-xl">
              <div className="absolute -right-12 -top-12 h-56 w-56 rounded-full bg-white/10 blur-3xl" />
              <div className="absolute -bottom-16 left-1/3 h-48 w-48 rounded-full bg-indigo-400/20 blur-3xl" />

              <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1 text-xs font-semibold tracking-wide backdrop-blur-sm border border-white/15">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    FACULTY CO ATTAINMENT STUDIO
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                    Course Outcome (CO) Surveys
                  </h1>
                  <p className="max-w-2xl text-sm text-indigo-100/90">
                    Select your allocated subject for the active semester range to launch a 0–3 Course
                    Outcome (CO) Survey and automatically sync attainment marks to Mark Entry.
                  </p>
                </div>

                {/* KPI Pills */}
                <div className="grid grid-cols-3 gap-3 shrink-0">
                  <div className="rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 px-4 py-3 text-center">
                    <div className="text-2xl font-black">{allocatedSubjects.length}</div>
                    <div className="text-[11px] font-medium text-indigo-200 uppercase tracking-wider">
                      Subjects
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 px-4 py-3 text-center">
                    <div className="text-2xl font-black">{surveys.length}</div>
                    <div className="text-[11px] font-medium text-indigo-200 uppercase tracking-wider">
                      Published
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 px-4 py-3 text-center">
                    <div className="text-2xl font-black">{totalResponsesCount}</div>
                    <div className="text-[11px] font-medium text-indigo-200 uppercase tracking-wider">
                      Responses
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 1: Allocated Subjects based on Semester Range */}
            <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <BookOpen className="h-5 w-5 text-indigo-600" />
                    Your Allocated Subjects
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any subject card to create a CO Attainment Survey (0–3 Rating Scale).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeSemesters.length > 0 && (
                    <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                      <Calendar className="h-3.5 w-3.5" />
                      Active Range: {activeSemesters[0].semesterType || "Odd"} Sem ({activeSemesters[0].academicYear})
                    </div>
                  )}
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setSemesterScope("active")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        semesterScope === "active"
                          ? "bg-white text-indigo-700 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Current Semester Range
                    </button>
                    <button
                      type="button"
                      onClick={() => setSemesterScope("all")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        semesterScope === "all"
                          ? "bg-white text-indigo-700 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      All Allocated
                    </button>
                  </div>
                </div>
              </div>

              {allocatedSubjects.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 py-12 text-center">
                  <BookOpen className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-700">
                    No allocated subjects found for the{" "}
                    {semesterScope === "active" ? "current semester range" : "your account"}.
                  </p>
                  {semesterScope === "active" && assignedGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSemesterScope("all")}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      View All Allocated Subjects ({assignedGroups.length} groups)
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {allocatedSubjects.map((sub) => (
                    <button
                      key={sub.key}
                      type="button"
                      onClick={() => handleStartBuilder(sub)}
                      className="group text-left rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-slate-50/50 p-5 hover:border-indigo-400 hover:shadow-lg hover:shadow-indigo-500/10 transition-all duration-200"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 border border-indigo-100">
                          {sub.subjectCode}
                        </span>
                        <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                          Sem {sub.semester}
                        </span>
                      </div>
                      <h3 className="mt-3 text-sm font-bold text-slate-900 line-clamp-2 group-hover:text-indigo-700 transition-colors">
                        {sub.subjectName}
                      </h3>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-500">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5">
                          {formatProgDisplay(sub.progKey)}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5">
                          {sub.department.replace(/_/g, " ")}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5">
                          Batch {sub.batch}
                        </span>
                        {sub.sections?.length > 0 && (
                          <span className="rounded-md bg-violet-50 text-violet-700 px-2 py-0.5">
                            Sec {sub.sections.join(", ")}
                          </span>
                        )}
                      </div>
                      <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-emerald-700">
                        <span>Create CO Survey</span>
                        <span className="inline-flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                          <Plus className="h-4 w-4" /> Launch Builder
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Section 2: Published Surveys */}
            <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <ClipboardList className="h-5 w-5 text-indigo-600" />
                    Posted CO Surveys & Responses
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any posted CO survey to inspect student-wise 0–3 attainment marks.
                  </p>
                </div>
              </div>

              {surveysLoading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
                </div>
              ) : filteredSurveys.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 py-12 text-center">
                  <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-600">
                    No surveys published yet. Select a subject above to create one!
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredSurveys.map((s) => {
                    const isCo = s.surveyType === "co";
                    return (
                      <div
                        key={s.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 hover:border-indigo-300 hover:shadow-md transition-all flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold ${
                                isCo
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-violet-50 text-violet-700 border border-violet-200"
                              }`}
                            >
                              {isCo ? (
                                <Target className="h-3.5 w-3.5" />
                              ) : (
                                <MessageSquareHeart className="h-3.5 w-3.5" />
                              )}
                              {isCo ? "CO Survey (0–3 Scale)" : "Feedback Survey (Anonymous)"}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                s.isActive
                                  ? "bg-sky-50 text-sky-700"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {s.isActive ? "Active" : "Closed"}
                            </span>
                          </div>

                          <h3
                            onClick={() => handleOpenResponses(s)}
                            className="text-base font-bold text-slate-900 hover:text-indigo-700 cursor-pointer transition-colors"
                          >
                            {s.title}
                          </h3>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            <span className="font-semibold text-slate-700">
                              {s.subjectCode} — {s.subjectName}
                            </span>
                            <span>•</span>
                            <span>Sem {s.semester}</span>
                            <span>•</span>
                            <span>Batch {s.batch}</span>
                            {s.sections?.length > 0 && (
                              <>
                                <span>•</span>
                                <span>Sec {s.sections.join(", ")}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <Users className="h-4 w-4 text-indigo-500" />
                              {s.responseCount || 0} Responses
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Layers className="h-4 w-4 text-slate-400" />
                              {s.questions?.length || 0} Qs
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleActive(s)}
                              title={s.isActive ? "Close Survey" : "Reopen Survey"}
                              className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
                            >
                              {s.isActive ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSurvey(s)}
                              title="Delete Survey"
                              className="rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenResponses(s)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors shadow-sm"
                            >
                              <BarChart3 className="h-3.5 w-3.5" />
                              View Responses
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* ==================== VIEW 2: FORM BUILDER (FEEDBACK OR CO) ==================== */}
        {viewMode === "builder" && builderSubject && (
          <div className="w-full space-y-5">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-5 py-3.5 shadow-sm">
              <button
                type="button"
                onClick={() => setViewMode("home")}
                className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Subjects
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Eye className="h-4 w-4" />
                  Preview Form
                </button>
                <button
                  type="button"
                  disabled={publishing || questions.length === 0}
                  onClick={handlePublishSurvey}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2 text-xs font-bold text-white shadow-md shadow-indigo-500/20 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50"
                >
                  {publishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Publish Survey
                </button>
              </div>
            </div>

            {/* Form Header Card (Google/MS Forms style) */}
            <div className="overflow-hidden rounded-3xl bg-white border border-slate-200 shadow-sm">
              <div className="h-3 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500" />
              <div className="p-6 sm:p-8 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                    {builderSubject.subjectCode} — {builderSubject.subjectName}
                  </span>
                  <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                    Sem {builderSubject.semester} • Batch {builderSubject.batch} • {builderSubject.regulation}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold bg-emerald-50 text-emerald-700">
                    CO Survey (Locked 0–3 Rating)
                  </span>
                </div>

                <input
                  type="text"
                  value={surveyTitle}
                  onChange={(e) => setSurveyTitle(e.target.value)}
                  placeholder="Survey Title"
                  className="w-full border-b-2 border-transparent focus:border-indigo-500 bg-transparent text-2xl font-extrabold text-slate-900 outline-none pb-1 transition-colors"
                />
                <textarea
                  value={surveyDescription}
                  onChange={(e) => setSurveyDescription(e.target.value)}
                  placeholder="Form description or instructions for students..."
                  rows={2}
                  className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400 focus:bg-white"
                />

                {/* Target Sections */}
                {builderSubject.sections?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs font-semibold text-slate-500">Target Sections:</span>
                    {builderSubject.sections.map((sec) => {
                      const checked = selectedSections.includes(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            setSelectedSections((prev) =>
                              checked ? prev.filter((x) => x !== sec) : [...prev, sec]
                            )
                          }
                          className={`rounded-lg px-3 py-1 text-xs font-bold border transition-all ${
                            checked
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                          }`}
                        >
                          Section {sec}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Indirect Assessment Exam Link */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-slate-100">
                  <span className="text-xs font-bold text-emerald-700 shrink-0">
                    Mark Entry Indirect Exam:
                  </span>
                  <select
                    value={linkedExamName}
                    onChange={(e) => setLinkedExamName(e.target.value)}
                    className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-bold text-emerald-900 outline-none focus:border-emerald-500"
                  >
                    <option value="">Auto-Match Any Indirect Assessment Exam</option>
                    {indirectAssessmentExams.map((cfg) => (
                      <option key={cfg.id} value={cfg.examName}>
                        {cfg.examName} ({cfg.regulation || "All Regs"})
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-slate-500">
                    Student CO marks (0–3) will auto-fetch into Mark Entry for this exam.
                  </span>
                </div>
              </div>
            </div>

            {/* CO Survey Mode Info */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 flex items-start gap-3">
              <Target className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-900 space-y-1">
                <p className="font-bold">
                  Course Outcome (CO) Survey Rules Enforced
                </p>
                <p>
                  This subject has <strong>{questions.length}</strong> configured Course Outcome(s).
                  The question count is strictly locked to the subject&apos;s COs, and the answer field
                  is strictly locked to a <strong>0 to 3 Rating Scale</strong>.
                </p>
              </div>
            </div>

            {loadingCOs && (
              <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-emerald-600" />
                <p className="text-sm font-semibold text-slate-600">
                  Loading Course Outcomes for {builderSubject.subjectCode}...
                </p>
              </div>
            )}

            {coError && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-sm text-rose-800 font-medium">{coError}</div>
              </div>
            )}

            {/* Question Cards */}
            <div className="space-y-4">
              {questions.map((q, idx) => {
                const isActive = activeQuestionId === q.id;
                const isCo = true;

                return (
                  <div
                    key={q.id}
                    onClick={() => setActiveQuestionId(q.id)}
                    className={`relative rounded-2xl bg-white border transition-all duration-150 p-6 space-y-4 ${
                      isActive
                        ? "border-indigo-400 shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-400/30"
                        : "border-slate-200 shadow-sm hover:border-slate-300"
                    }`}
                  >
                    {/* Left Accent Strip */}
                    {isActive && (
                      <div
                        className={`absolute left-0 top-4 bottom-4 w-1.5 rounded-r-full ${
                          isCo ? "bg-emerald-500" : "bg-indigo-600"
                        }`}
                      />
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                      <div className="flex-1 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-100 px-2 text-xs font-bold text-slate-700">
                            Q{idx + 1}
                          </span>
                          {isCo && q.coCode && (
                            <span className="inline-flex items-center rounded-md bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
                              {q.coCode}
                            </span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={q.text}
                          onChange={(e) => updateQuestion(q.id, { text: e.target.value })}
                          placeholder={`Enter Question ${idx + 1}...`}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-indigo-500 focus:bg-white transition-all"
                        />
                      </div>

                      {/* Field Type Selector */}
                      <div className="sm:w-56 shrink-0">
                        {isCo ? (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800 flex items-center justify-between">
                            <span>Rating (0 to 3)</span>
                            <Lock className="h-3.5 w-3.5" />
                          </div>
                        ) : (
                          <select
                            value={q.type}
                            onChange={(e) => updateQuestion(q.id, { type: e.target.value })}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                          >
                            {QUESTION_TYPES.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>

                    {/* Field Type Preview / Options Editor */}
                    <div className="pl-1">
                      {q.type === "short_para" && (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-400">
                          Short answer text (single line)
                        </div>
                      )}

                      {q.type === "long_para" && (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-xs text-slate-400">
                          Long answer paragraph (multi-line text area)
                        </div>
                      )}

                      {q.type === "rating" && (
                        <div className="flex items-center gap-2 py-1">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <div
                              key={n}
                              className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-200 bg-amber-50/70 text-amber-500"
                            >
                              <Star className="h-4 w-4 fill-amber-400" />
                            </div>
                          ))}
                          <span className="text-xs font-medium text-slate-500 ml-2">
                            1 to 5 Star Rating
                          </span>
                        </div>
                      )}

                      {q.type === "co_rating" && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                          {CO_SCALE_LABELS.map((item) => (
                            <div
                              key={item.value}
                              className={`rounded-xl border px-3 py-2 text-center text-xs font-bold ${item.color}`}
                            >
                              {item.label}
                            </div>
                          ))}
                        </div>
                      )}

                      {(q.type === "single_ans" || q.type === "multiple_ans") && (
                        <div className="space-y-2 pt-1">
                          {(q.options || []).map((opt, optIdx) => (
                            <div key={optIdx} className="flex items-center gap-2.5">
                              {q.type === "single_ans" ? (
                                <CircleDot className="h-4 w-4 text-indigo-400 shrink-0" />
                              ) : (
                                <CheckSquare className="h-4 w-4 text-indigo-400 shrink-0" />
                              )}
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) => updateOption(q.id, optIdx, e.target.value)}
                                placeholder={`Option ${optIdx + 1}`}
                                className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                              />
                              <button
                                type="button"
                                onClick={() => removeOption(q.id, optIdx)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => addOption(q.id)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 pt-1"
                          >
                            <Plus className="h-3.5 w-3.5" /> Add Option
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Card Footer Controls */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1">
                        {!isCo && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveQuestion(idx, -1);
                              }}
                              disabled={idx === 0}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                              title="Move Up"
                            >
                              <ArrowUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveQuestion(idx, 1);
                              }}
                              disabled={idx === questions.length - 1}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                              title="Move Down"
                            >
                              <ArrowDown className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                duplicateQuestion(idx);
                              }}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              title="Duplicate Question"
                            >
                              <Copy className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeQuestion(q.id);
                              }}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete Question"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>

                      {/* Required Toggle */}
                      <label
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "14px",
                          cursor: "pointer",
                          userSelect: "none",
                          margin: 0,
                        }}
                      >
                        <span
                          className="text-xs font-semibold text-slate-600"
                          style={{ whiteSpace: "nowrap", lineHeight: 1 }}
                        >
                          Required
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(q.required)}
                          onChange={() => updateQuestion(q.id, { required: !q.required })}
                          style={{
                            position: "absolute",
                            opacity: 0,
                            width: 0,
                            height: 0,
                            margin: 0,
                            padding: 0,
                            pointerEvents: "none",
                          }}
                        />
                        <span
                          aria-hidden="true"
                          style={{
                            position: "relative",
                            display: "inline-block",
                            width: "44px",
                            height: "24px",
                            flexShrink: 0,
                            borderRadius: "9999px",
                            backgroundColor: q.required ? "#4f46e5" : "#cbd5e1",
                            transition: "background-color 0.2s ease",
                          }}
                        >
                          <span
                            style={{
                              position: "absolute",
                              top: "3px",
                              left: q.required ? "23px" : "3px",
                              width: "18px",
                              height: "18px",
                              borderRadius: "9999px",
                              backgroundColor: "#ffffff",
                              boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                              transition: "left 0.2s ease",
                            }}
                          />
                        </span>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

          </div>
        )}

        {/* ==================== VIEW 3: RESPONSES & ANALYTICS ==================== */}
        {viewMode === "responses" && selectedSurvey && (
          <div className="space-y-6">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-5 py-3.5 shadow-sm">
              <button
                type="button"
                onClick={() => setViewMode("home")}
                className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Surveys
              </button>

              <div className="flex items-center gap-2">
                {selectedSurvey.surveyType === "co" && responses.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCoCsv}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
                  >
                    <Download className="h-4 w-4" />
                    Export CO Marks CSV
                  </button>
                )}
              </div>
            </div>

            {/* Survey Summary Header */}
            <div className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                        selectedSurvey.surveyType === "co"
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-violet-50 text-violet-700 border border-violet-200"
                      }`}
                    >
                      {selectedSurvey.surveyType === "co" ? (
                        <>
                          <Target className="h-3.5 w-3.5" /> CO Survey Analytics (Student-wise)
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3.5 w-3.5" /> Anonymous Feedback Analytics
                        </>
                      )}
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                      {selectedSurvey.subjectCode} — {selectedSurvey.subjectName}
                    </span>
                  </div>
                  <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                    {selectedSurvey.title}
                  </h1>
                </div>

                <div className="flex items-center gap-3">
                  <div className="rounded-2xl bg-indigo-50 border border-indigo-100 px-5 py-3 text-center">
                    <div className="text-2xl font-black text-indigo-700">{responses.length}</div>
                    <div className="text-[11px] font-bold text-indigo-500 uppercase">
                      Submissions
                    </div>
                  </div>
                  {selectedSurvey.surveyType === "co" && coStats && (
                    <div className="rounded-2xl bg-emerald-50 border border-emerald-100 px-5 py-3 text-center">
                      <div className="text-2xl font-black text-emerald-700">
                        {coStats.overallAvg}
                        <span className="text-sm font-semibold text-emerald-500">/3</span>
                      </div>
                      <div className="text-[11px] font-bold text-emerald-600 uppercase">
                        Overall Avg
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {selectedSurvey.surveyType === "feedback" && (
                <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-2.5 text-xs font-semibold text-violet-800 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-violet-600 shrink-0" />
                  Privacy Mode Active: Student names, register numbers, and identities are completely hidden for Feedback Surveys.
                </div>
              )}
            </div>

            {responsesLoading ? (
              <div className="flex justify-center py-14">
                <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
              </div>
            ) : responses.length === 0 ? (
              <div className="rounded-3xl bg-white border border-slate-200 p-14 text-center">
                <Users className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-3 text-sm font-semibold text-slate-600">
                  No students have submitted this survey yet.
                </p>
              </div>
            ) : selectedSurvey.surveyType === "feedback" ? (
              /* ---------- FEEDBACK SURVEY RESPONSES (ANONYMOUS) ---------- */
              <div className="space-y-5">
                <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setFeedbackTab("summary")}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                      feedbackTab === "summary"
                        ? "bg-indigo-600 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Aggregated Summary
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackTab("individual")}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                      feedbackTab === "individual"
                        ? "bg-indigo-600 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Anonymous Responses ({responses.length})
                  </button>
                </div>

                {feedbackTab === "summary" ? (
                  <div className="space-y-4">
                    {(selectedSurvey.questions || []).map((q, qIdx) => {
                      const qAnswers = responses
                        .map((r) => r.answers?.[q.id])
                        .filter((v) => v !== undefined && v !== null && v !== "");

                      return (
                        <div
                          key={q.id}
                          className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-4"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div>
                              <span className="text-xs font-bold text-indigo-600 uppercase">
                                Question {qIdx + 1} •{" "}
                                {QUESTION_TYPES.find((t) => t.id === q.type)?.label || q.type}
                              </span>
                              <h3 className="text-base font-bold text-slate-900 mt-1">{q.text}</h3>
                            </div>
                            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 shrink-0">
                              {qAnswers.length} answered
                            </span>
                          </div>

                          {/* Rating Summary */}
                          {q.type === "rating" && (
                            <div className="space-y-3">
                              {(() => {
                                const nums = qAnswers.map(Number).filter((n) => !isNaN(n));
                                const avg = nums.length
                                  ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)
                                  : "0.00";
                                return (
                                  <>
                                    <div className="flex items-center gap-3">
                                      <span className="text-3xl font-black text-amber-500">
                                        {avg}
                                      </span>
                                      <span className="text-xs font-semibold text-slate-500">
                                        / 5.00 Average Rating
                                      </span>
                                    </div>
                                    <div className="space-y-1.5">
                                      {[5, 4, 3, 2, 1].map((star) => {
                                        const count = nums.filter((n) => n === star).length;
                                        const pct = nums.length
                                          ? Math.round((count / nums.length) * 100)
                                          : 0;
                                        return (
                                          <div key={star} className="flex items-center gap-3 text-xs">
                                            <span className="w-10 font-bold text-slate-700">
                                              {star} ★
                                            </span>
                                            <div className="flex-1 h-2.5 rounded-full bg-slate-100 overflow-hidden">
                                              <div
                                                className="h-full rounded-full bg-amber-400 transition-all"
                                                style={{ width: `${pct}%` }}
                                              />
                                            </div>
                                            <span className="w-16 text-right font-semibold text-slate-600">
                                              {count} ({pct}%)
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </>
                                );
                              })()}
                            </div>
                          )}

                          {/* Single / Multiple Choice Summary */}
                          {(q.type === "single_ans" || q.type === "multiple_ans") && (
                            <div className="space-y-2.5">
                              {(q.options || []).map((opt, optIdx) => {
                                const count = qAnswers.filter((ans) =>
                                  Array.isArray(ans) ? ans.includes(opt) : ans === opt
                                ).length;
                                const pct = qAnswers.length
                                  ? Math.round((count / qAnswers.length) * 100)
                                  : 0;
                                return (
                                  <div key={optIdx} className="space-y-1">
                                    <div className="flex justify-between text-xs font-semibold text-slate-700">
                                      <span>{opt}</span>
                                      <span>
                                        {count} ({pct}%)
                                      </span>
                                    </div>
                                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                      <div
                                        className="h-full rounded-full bg-indigo-500 transition-all"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Short / Long Paragraph Responses */}
                          {(q.type === "short_para" || q.type === "long_para") && (
                            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                              {qAnswers.length === 0 ? (
                                <p className="text-xs text-slate-400 italic">No text responses.</p>
                              ) : (
                                qAnswers.map((txt, tIdx) => (
                                  <div
                                    key={tIdx}
                                    className="rounded-xl bg-slate-50 border border-slate-200/80 px-4 py-2.5 text-sm text-slate-700"
                                  >
                                    {String(txt)}
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {responses.map((r, rIdx) => (
                      <div
                        key={r.id}
                        className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-3"
                      >
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Anonymous Response #{rIdx + 1}
                          </span>
                          <span className="text-xs text-slate-400">
                            {r.submittedAt?.toDate?.()?.toLocaleString?.() || ""}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {(selectedSurvey.questions || []).map((q, qIdx) => {
                            const val = r.answers?.[q.id];
                            const display = Array.isArray(val)
                              ? val.join(", ")
                              : val !== undefined && val !== null && val !== ""
                              ? q.type === "rating"
                                ? `${val} / 5 ★`
                                : String(val)
                              : "—";
                            return (
                              <div key={q.id} className="rounded-xl bg-slate-50 p-3">
                                <div className="text-[11px] font-bold text-slate-500">
                                  Q{qIdx + 1}. {q.text}
                                </div>
                                <div className="mt-1 text-sm font-semibold text-slate-800">
                                  {display}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* ---------- CO SURVEY RESPONSES (WITH STUDENT DETAILS & 0-3 MARKS) ---------- */
              <div className="space-y-6">
                {/* CO Attainment Cards */}
                {coStats && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {coStats.perCo.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-700 border border-emerald-200">
                            {c.code}
                          </span>
                          <span className="text-lg font-black text-slate-900">
                            {c.avg}{" "}
                            <span className="text-xs font-semibold text-slate-400">/ 3.00</span>
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-2">{c.description}</p>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all"
                            style={{ width: `${c.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Student-wise CO Marks Table */}
                <div className="rounded-3xl bg-white border border-slate-200 shadow-sm overflow-hidden">
                  <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h3 className="text-base font-bold text-slate-900">
                      Student-wise CO Marks (0–3 Scale)
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <input
                          type="text"
                          value={coSearch}
                          onChange={(e) => setCoSearch(e.target.value)}
                          placeholder="Search name or reg no..."
                          className="rounded-xl border border-slate-200 pl-9 pr-3 py-1.5 text-xs font-medium outline-none focus:border-indigo-500"
                        />
                      </div>
                      {selectedSurvey.sections?.length > 1 && (
                        <select
                          value={coSectionFilter}
                          onChange={(e) => setCoSectionFilter(e.target.value)}
                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold outline-none focus:border-indigo-500"
                        >
                          <option value="all">All Sections</option>
                          {selectedSurvey.sections.map((sec) => (
                            <option key={sec} value={sec}>
                              Section {sec}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-bold uppercase tracking-wider border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-3">#</th>
                          <th className="px-4 py-3">Register No</th>
                          <th className="px-4 py-3">Student Name</th>
                          <th className="px-4 py-3">Sec</th>
                          {(selectedSurvey.questions || []).map((q, i) => (
                            <th key={q.id} className="px-4 py-3 text-center">
                              {q.coCode || `CO${i + 1}`}
                            </th>
                          ))}
                          <th className="px-4 py-3 text-center">Avg</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredCoResponses.map((r, idx) => {
                          const qs = selectedSurvey.questions || [];
                          const vals = qs.map((q) => {
                            const v = r.answers?.[q.id];
                            return v !== undefined && v !== null && v !== "" ? Number(v) : null;
                          });
                          const validVals = vals.filter((v) => v !== null);
                          const avg = validVals.length
                            ? (validVals.reduce((a, b) => a + b, 0) / validVals.length).toFixed(2)
                            : "0.00";
                          return (
                            <tr key={r.id} className="hover:bg-slate-50/80">
                              <td className="px-4 py-3 font-semibold text-slate-500">{idx + 1}</td>
                              <td className="px-4 py-3 font-mono font-bold text-slate-800">
                                {r.regNo || "—"}
                              </td>
                              <td className="px-4 py-3 font-semibold text-slate-900">
                                {r.studentName || "Student"}
                              </td>
                              <td className="px-4 py-3 text-slate-600">{r.section || "—"}</td>
                              {vals.map((v, vIdx) => {
                                const badgeClass =
                                  v === 3
                                    ? "bg-emerald-100 text-emerald-800"
                                    : v === 2
                                    ? "bg-sky-100 text-sky-800"
                                    : v === 1
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-rose-100 text-rose-800";
                                return (
                                  <td key={vIdx} className="px-4 py-3 text-center">
                                    <span
                                      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg font-extrabold ${badgeClass}`}
                                    >
                                      {v !== null ? v : "—"}
                                    </span>
                                  </td>
                                );
                              })}
                              <td className="px-4 py-3 text-center font-black text-indigo-700">
                                {avg}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== MODAL 2: LIVE FORM PREVIEW ==================== */}
        {showPreviewModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl bg-slate-50 p-6 sm:p-8 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3 py-1 text-xs font-bold text-indigo-700">
                  <Eye className="h-3.5 w-3.5" /> Student View Preview
                </span>
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(false)}
                  className="rounded-xl p-2 text-slate-500 hover:bg-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2">
                <h2 className="text-xl font-extrabold text-slate-900">{surveyTitle}</h2>
                {surveyDescription && <p className="text-sm text-slate-600">{surveyDescription}</p>}
              </div>

              {questions.map((q, idx) => (
                <div key={q.id} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
                  <div className="text-sm font-bold text-slate-900">
                    {idx + 1}. {q.text || "(Untitled Question)"}{" "}
                    {q.required && <span className="text-rose-500">*</span>}
                  </div>
                  {q.type === "short_para" && (
                    <input
                      disabled
                      placeholder="Your short answer..."
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    />
                  )}
                  {q.type === "long_para" && (
                    <textarea
                      disabled
                      rows={3}
                      placeholder="Your detailed answer..."
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    />
                  )}
                  {q.type === "rating" && (
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star key={n} className="h-6 w-6 text-slate-300" />
                      ))}
                    </div>
                  )}
                  {q.type === "co_rating" && (
                    <div className="grid grid-cols-4 gap-2">
                      {[0, 1, 2, 3].map((n) => (
                        <div
                          key={n}
                          className="rounded-xl border border-slate-200 py-2 text-center text-xs font-bold text-slate-600"
                        >
                          {n}
                        </div>
                      ))}
                    </div>
                  )}
                  {(q.type === "single_ans" || q.type === "multiple_ans") && (
                    <div className="space-y-2">
                      {(q.options || []).map((o, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs text-slate-700">
                          {q.type === "single_ans" ? (
                            <CircleDot className="h-4 w-4 text-slate-400" />
                          ) : (
                            <CheckSquare className="h-4 w-4 text-slate-400" />
                          )}
                          <span>{o}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
