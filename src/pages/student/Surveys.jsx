import { useState, useEffect, useMemo, useCallback } from "react";
import { auth, db } from "../../firebase";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  increment,
  serverTimestamp,
} from "firebase/firestore";
import { formatProgDisplay, formatProgrammeKey } from "../../lib/utils";
import { getCachedStudentProfile, setCachedStudentProfile } from "../../lib/studentSession";
import { useRegulations } from "../../hooks/useRegulations";
import {
  ClipboardList,
  Star,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Target,
  MessageSquareHeart,
  ArrowLeft,
  Send,
  Lock,
  Sparkles,
  Check,
  BookOpen,
} from "lucide-react";

const sanitizeKey = (key) => {
  if (!key) return "";
  return String(key).replace(/[.#$[\]/ ]/g, "_");
};

const normClean = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

const CO_SCALE_OPTIONS = [
  { value: 0, title: "0", subtitle: "Not Attained", activeCls: "bg-rose-600 text-white border-rose-600 shadow-md shadow-rose-500/20" },
  { value: 1, title: "1", subtitle: "Low", activeCls: "bg-amber-500 text-white border-amber-500 shadow-md shadow-amber-500/20" },
  { value: 2, title: "2", subtitle: "Moderate", activeCls: "bg-sky-600 text-white border-sky-600 shadow-md shadow-sky-500/20" },
  { value: 3, title: "3", subtitle: "High", activeCls: "bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-500/20" },
];

export default function StudentSurveys() {
  const [currentUid, setCurrentUid] = useState(null);
  const [studentData, setStudentData] = useState(() => getCachedStudentProfile());
  const [loading, setLoading] = useState(!getCachedStudentProfile());
  const { getRegulationForBatch } = useRegulations();

  const [allSurveys, setAllSurveys] = useState([]);
  // Set of lock keys: `${surveyId}` (for CO) or `${surveyId}:::${normCode}` (for multi-subject feedback)
  const [submittedKeys, setSubmittedKeys] = useState(new Set());
  const [enrolledCodesSet, setEnrolledCodesSet] = useState(null);
  const [restrictedEnrolCodes, setRestrictedEnrolCodes] = useState(new Set());

  // Subjects & Faculty map resolved for this student
  const [syllabusDocs, setSyllabusDocs] = useState([]);
  const [subjectAssignments, setSubjectAssignments] = useState([]);
  const [facultyUsersMap, setFacultyUsersMap] = useState({});
  const [coursesMap, setCoursesMap] = useState({});
  const [activeSemConfigs, setActiveSemConfigs] = useState([]);

  const [activeSurvey, setActiveSurvey] = useState(null);
  const [activeSubjectCtx, setActiveSubjectCtx] = useState(null); // { subjectCode, subjectName, facultyName }
  const [answers, setAnswers] = useState({});
  const [validationErrors, setValidationErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [filterTab, setFilterTab] = useState("pending"); // "pending" | "completed" | "all"
  const [toast, setToast] = useState(null);

  const showToast = useCallback((msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // 1. Load Student Profile
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setCurrentUid(null);
        setLoading(false);
        return;
      }
      setCurrentUid(user.uid);
      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        if (snap.exists()) {
          let uData = snap.data();
          const profData = uData._profile_data || {};
          const stuData = uData._student_data || {};
          const reg =
            uData.regNo ||
            uData.registerNo ||
            uData.rollNo ||
            uData.admissionNo ||
            profData.regNo ||
            stuData.regNo ||
            "";
          if (reg && (!uData.programme || !uData.department || !uData.batch)) {
            try {
              const idxSnap = await getDoc(doc(db, "student_index", sanitizeKey(reg)));
              if (idxSnap.exists()) {
                const idxData = idxSnap.data();
                uData = {
                  ...idxData,
                  ...uData,
                  programme: uData.programme || idxData.programme || idxData.degree || "",
                  department: uData.department || idxData.department || idxData.dept || idxData.branch || "",
                  batch: uData.batch || idxData.batch || idxData.batchYear || "",
                };
              }
            } catch (_) {}
          }
          setStudentData(uData);
          setCachedStudentProfile(user.uid, uData);
        }
      } catch (err) {
        console.error("Error loading student profile:", err);
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, []);

  const studentMeta = useMemo(() => {
    if (!studentData) return null;
    const prof = studentData._profile_data || {};
    const stu = studentData._student_data || {};
    const regNo = String(
      studentData.regNo ||
        studentData.registerNo ||
        studentData.rollNo ||
        studentData.admissionNo ||
        prof.regNo ||
        stu.regNo ||
        ""
    ).trim();
    const name = String(
      studentData.studentName ||
        studentData.name ||
        studentData.displayName ||
        prof.name ||
        stu.name ||
        "Student"
    ).trim();
    const programme = String(
      studentData.programme || studentData.program || studentData.degree || prof.programme || stu.programme || ""
    ).trim();
    const department = String(
      studentData.department || studentData.dept || studentData.branch || prof.department || stu.department || ""
    ).trim();
    const batch = String(
      studentData.batch || studentData.batchYear || prof.batch || stu.batch || ""
    ).trim();
    const section = String(
      studentData.section || studentData.sec || prof.section || stu.section || ""
    ).trim();

    return { regNo, name, programme, department, batch, section };
  }, [studentData]);

  // 2. Load Syllabus, Subject Assignments, Courses, Users, Semester Config & Enrolments
  useEffect(() => {
    const fetchReferenceData = async () => {
      try {
        const [sylSnap, assignSnap, coursesSnap, usersSnap, semSnap] = await Promise.all([
          getDocs(collection(db, "syllabus_data")),
          getDocs(collection(db, "subject_assignments")),
          getDocs(collection(db, "courses")),
          getDocs(collection(db, "users")),
          getDocs(collection(db, "semester_config")),
        ]);

        setSyllabusDocs(sylSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setSubjectAssignments(assignSnap.docs.map((d) => ({ id: d.id, data: d.data() })));

        const cMap = {};
        coursesSnap.forEach((d) => {
          const data = d.data() || {};
          const code = String(data.code || data.courseCode || "").trim().toUpperCase();
          if (code) {
            const existing = cMap[code] || {};
            cMap[code] = {
              name: data.name || data.title || data.courseName || existing.name || "",
              type: data.type || data.courseType || data.category || existing.type || "",
            };
          }
        });
        setCoursesMap(cMap);

        const uMap = {};
        usersSnap.forEach((d) => {
          const u = d.data() || {};
          if (u.role && u.role !== "Student") {
            uMap[d.id] = u.facultyName || u.name || u.displayName || u.email || "Faculty";
          }
        });
        setFacultyUsersMap(uMap);

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const activeSems = semSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((cfg) => {
            if (!cfg.startDate || !cfg.endDate) return false;
            const s = new Date(cfg.startDate + "T00:00:00");
            const e = new Date(cfg.endDate + "T00:00:00");
            return today >= s && today <= e;
          });
        setActiveSemConfigs(activeSems);
      } catch (err) {
        console.debug("Reference data fetch warning:", err);
      }
    };
    fetchReferenceData();
  }, []);

  useEffect(() => {
    if (!studentMeta || !studentMeta.regNo) return;
    const fetchEnrolments = async () => {
      try {
        const snap = await getDocs(collection(db, "course_enrolments"));
        const enrolled = new Set();
        const restricted = new Set();
        const studentIds = new Set(
          [
            studentMeta.regNo,
            studentData?.admissionNo,
            studentData?.rollNo,
            studentData?.registerNo,
          ]
            .filter(Boolean)
            .map((x) => normClean(x))
        );

        const stuProg = normClean(formatProgrammeKey(studentMeta.programme) || studentMeta.programme);
        const stuDept = normClean(studentMeta.department);
        const stuBatch = normClean(studentMeta.batch);

        snap.forEach((d) => {
          const docNorm = normClean(d.id);
          if (stuBatch && !docNorm.includes(stuBatch)) return;
          if (stuDept && !docNorm.includes(stuDept)) return;
          if (stuProg && !docNorm.includes(stuProg)) return;

          const data = d.data() || {};
          Object.entries(data).forEach(([courseCode, list]) => {
            if (courseCode.startsWith("_")) return;
            if (Array.isArray(list)) {
              restricted.add(normClean(courseCode));
              const isEnrolled = list.some((entry) => {
                const idVal =
                  typeof entry === "object" && entry !== null
                    ? entry.regNo || entry.admissionNo || entry.id || ""
                    : entry;
                return studentIds.has(normClean(idVal));
              });
              if (isEnrolled) enrolled.add(normClean(courseCode));
            }
          });
        });

        setEnrolledCodesSet(enrolled);
        setRestrictedEnrolCodes(restricted);
      } catch (err) {
        console.debug("Course enrolments lookup skipped:", err);
      }
    };
    fetchEnrolments();
  }, [studentMeta, studentData]);

  // 3. Load All Surveys
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "surveys"), (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setAllSurveys(list);
    });
    return () => unsub();
  }, []);

  // 4. Load Student's Submission Locks
  useEffect(() => {
    if (!currentUid) return;
    const q = query(collection(db, "survey_locks"), where("studentUid", "==", currentUid));
    const unsub = onSnapshot(q, (snap) => {
      const keys = new Set();
      snap.forEach((d) => {
        const data = d.data();
        if (data.surveyId) {
          if (data.subjectCode) {
            keys.add(`${data.surveyId}:::${normClean(data.subjectCode)}`);
          } else {
            keys.add(data.surveyId);
          }
        }
      });
      setSubmittedKeys(keys);
    });
    return () => unsub();
  }, [currentUid]);

  // Resolve Student's EXACT Current Semester & Academic Year from semester_config + batch
  const currentSemAndAy = useMemo(() => {
    if (!studentMeta || !studentMeta.batch) return { semNum: "", academicYear: "", semesterType: "" };
    const stuProg = formatProgrammeKey(studentMeta.programme) || studentMeta.programme;
    const stuProgNorm = normClean(stuProg);
    const stuBatchNorm = normClean(studentMeta.batch);

    const matchedCfg = activeSemConfigs.find((cfg) => {
      if (cfg.programme && stuProgNorm) {
        const cProg = normClean(cfg.programme);
        const progOk =
          cProg === stuProgNorm ||
          cProg.includes(stuProgNorm) ||
          stuProgNorm.includes(cProg) ||
          (cProg === "ug" && (stuProgNorm.includes("be") || stuProgNorm.includes("btech")));
        if (!progOk) return false;
      }
      const cfgBatches = Array.isArray(cfg.batch) ? cfg.batch : cfg.batch ? [cfg.batch] : [];
      if (cfgBatches.length === 0) return true;
      return cfgBatches.some((b) => {
        const cb = normClean(b);
        return cb === stuBatchNorm || cb.includes(stuBatchNorm) || stuBatchNorm.includes(cb);
      });
    });

    if (matchedCfg && matchedCfg.academicYear) {
      const batchStart = parseInt(String(studentMeta.batch).split("-")[0], 10);
      const ayStart = parseInt(String(matchedCfg.academicYear).split("-")[0], 10);
      if (!isNaN(batchStart) && !isNaN(ayStart)) {
        const yearIdx = Math.max(0, ayStart - batchStart);
        const isOdd = String(matchedCfg.semesterType || "Odd").toLowerCase() === "odd";
        const semNum = String(yearIdx * 2 + (isOdd ? 1 : 2));
        return {
          semNum,
          academicYear: matchedCfg.academicYear,
          semesterType: matchedCfg.semesterType || "Odd",
        };
      }
    }
    return { semNum: "", academicYear: "", semesterType: "" };
  }, [studentMeta, activeSemConfigs]);

  // Helper: Resolve all subjects for this student for a given Feedback Survey (current semester only)
  const getSubjectsForFeedbackSurvey = useCallback(
    (survey) => {
      if (!studentMeta) return [];
      const stuProg = formatProgrammeKey(studentMeta.programme) || studentMeta.programme;
      const stuProgNorm = normClean(stuProg);
      const stuDeptNorm = normClean(studentMeta.department);
      const stuBatchNorm = normClean(studentMeta.batch);
      const stuSecNorm = normClean(studentMeta.section);

      const targetSem =
        String(survey.semester || currentSemAndAy.semNum || "").match(/\d+/)?.[0] || "";
      const targetAy = survey.academicYear || currentSemAndAy.academicYear || "";
      const regStr = getRegulationForBatch(stuProg, studentMeta.batch) || "";
      const regNorm = normClean(regStr);

      // 1. Collect faculty assignments for this student's class & current semester
      const subjectMap = {}; // upperCode -> { subjectCode, subjectName, facultyNames: Set }

      const isActiveOdd = currentSemAndAy.semesterType
        ? String(currentSemAndAy.semesterType).toLowerCase() === "odd"
        : activeSemConfigs[0]?.semesterType
        ? String(activeSemConfigs[0].semesterType).toLowerCase() === "odd"
        : null;

      subjectAssignments.forEach(({ id, data }) => {
        const parts = id.split("_");
        if (parts.length < 5) return;
        let sec = "";
        let semKey = parts.pop();
        if (!/^\d+$/.test(semKey) && parts.length >= 5) {
          sec = parts.pop();
        }
        const ayKey = parts.pop();
        const batchKey = parts.pop();
        let progExtracted = parts[0];
        let deptIdx = 1;
        if (["B", "M"].includes(parts[0]) && ["E", "Tech", "Sc", "Com"].includes(parts[1])) {
          progExtracted = `${parts[0]}_${parts[1]}`;
          deptIdx = 2;
        }
        const deptKey = parts.slice(deptIdx).join("_");

        if (stuProgNorm && normClean(progExtracted) !== stuProgNorm && !normClean(progExtracted).includes(stuProgNorm)) return;
        if (stuDeptNorm && !normClean(deptKey).includes(stuDeptNorm) && !stuDeptNorm.includes(normClean(deptKey))) return;
        if (stuBatchNorm && !normClean(batchKey).includes(stuBatchNorm) && !stuBatchNorm.includes(normClean(batchKey))) return;
        if (sec && stuSecNorm && normClean(sec) !== stuSecNorm) return;

        const semNum = String(semKey).match(/\d+/)?.[0] || "";
        if (targetSem) {
          if (semNum !== targetSem) return;
        } else if (isActiveOdd !== null && semNum) {
          const isOdd = parseInt(semNum, 10) % 2 !== 0;
          if (isOdd !== isActiveOdd) return;
        }
        if (targetAy && normClean(ayKey) !== normClean(targetAy)) {
          if (!normClean(ayKey).includes(normClean(targetAy)) && !normClean(targetAy).includes(normClean(ayKey))) {
            return;
          }
        }

        Object.entries(data || {}).forEach(([uid, codes]) => {
          if (uid.startsWith("_") || !Array.isArray(codes)) return;
          codes.forEach((rawCode) => {
            const code = String(rawCode || "").trim().toUpperCase();
            if (!code) return;
            if (restrictedEnrolCodes.has(normClean(code)) && enrolledCodesSet && !enrolledCodesSet.has(normClean(code))) {
              return;
            }
            if (!subjectMap[code]) {
              const cMeta = coursesMap[code];
              const cName = typeof cMeta === "object" ? cMeta.name : cMeta;
              const cType = typeof cMeta === "object" ? cMeta.type : "";
              subjectMap[code] = {
                subjectCode: code,
                subjectName: cName || code,
                courseType: cType || "",
                facultyNames: new Set(),
              };
            }
            if (facultyUsersMap[uid]) {
              subjectMap[code].facultyNames.add(facultyUsersMap[uid]);
            }
          });
        });
      });

      // 2. Enrich / fallback with syllabus_data for subject names & courseType
      const hasAssignedSubjects = Object.keys(subjectMap).length > 0;
      syllabusDocs.forEach((sDoc) => {
        const sDeptNorm = normClean(sDoc.department || "");
        if (stuDeptNorm && sDeptNorm && !sDeptNorm.includes(stuDeptNorm) && !stuDeptNorm.includes(sDeptNorm)) return;
        if (regNorm && sDoc.regulation && normClean(sDoc.regulation) !== regNorm && !normClean(sDoc.regulation).includes(regNorm)) {
          return;
        }

        const semestersObj = sDoc.semesters || sDoc;
        Object.entries(semestersObj || {}).forEach(([sKey, list]) => {
          if (!/^\d+$/.test(sKey) || !Array.isArray(list)) return;
          if (targetSem && sKey !== targetSem) return;
          if (!targetSem && isActiveOdd !== null) {
            const isOdd = parseInt(sKey, 10) % 2 !== 0;
            if (isOdd !== isActiveOdd) return;
          }

          list.forEach((sub) => {
            if (sub.isActive === false || sub.status === "inactive") return;
            const code = String(sub.code || sub.courseCode || "").trim().toUpperCase();
            if (!code) return;
            if (restrictedEnrolCodes.has(normClean(code)) && enrolledCodesSet && !enrolledCodesSet.has(normClean(code))) {
              return;
            }
            const cMeta = coursesMap[code];
            const cName = typeof cMeta === "object" ? cMeta.name : cMeta;
            const cType = (typeof cMeta === "object" ? cMeta.type : "") || sub.type || sub.courseType || sub.category || "";
            const name = sub.name || sub.title || sub.courseName || cName || code;
            if (!subjectMap[code]) {
              if (!hasAssignedSubjects) {
                subjectMap[code] = {
                  subjectCode: code,
                  subjectName: name,
                  courseType: cType,
                  facultyNames: new Set(),
                };
              }
            } else {
              if (subjectMap[code].subjectName === code && name) {
                subjectMap[code].subjectName = name;
              }
              if (!subjectMap[code].courseType && cType) {
                subjectMap[code].courseType = cType;
              }
            }
          });
        });
      });

      return Object.values(subjectMap)
        .map((item) => ({
          subjectCode: item.subjectCode,
          subjectName: item.subjectName,
          courseType: item.courseType || "",
          facultyName: Array.from(item.facultyNames).join(", "),
        }))
        .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
    },
    [
      studentMeta,
      currentSemAndAy,
      getRegulationForBatch,
      activeSemConfigs,
      subjectAssignments,
      restrictedEnrolCodes,
      enrolledCodesSet,
      coursesMap,
      facultyUsersMap,
      syllabusDocs,
    ]
  );

  // 5. Filter Surveys Relevant to This Student
  const studentSurveys = useMemo(() => {
    if (!studentMeta) return [];
    const stuProg = normClean(formatProgrammeKey(studentMeta.programme) || studentMeta.programme);
    const stuDept = normClean(studentMeta.department);
    const stuBatch = normClean(studentMeta.batch);
    const stuSec = normClean(studentMeta.section);

    return allSurveys
      .filter((s) => {
        if (s.status === "draft") return false;
        const sProg = normClean(s.progKey || s.programme);
        if (stuProg && sProg && sProg !== "all" && !(sProg === stuProg || sProg.includes(stuProg) || stuProg.includes(sProg))) {
          return false;
        }
        const sDept = normClean(s.department);
        if (stuDept && sDept && sDept !== "all" && !(sDept === stuDept || sDept.includes(stuDept) || stuDept.includes(sDept))) {
          return false;
        }
        const sBatch = normClean(s.batch);
        if (stuBatch && sBatch && sBatch !== "all" && !(sBatch === stuBatch || sBatch.includes(stuBatch) || stuBatch.includes(sBatch))) {
          return false;
        }
        // If survey targets active semester range (all active batches in department), verify student's batch is in activeSemConfigs
        if (s.surveyType === "feedback" && s.targetActiveSemesterRange && activeSemConfigs.length > 0 && stuBatch) {
          const batchInActiveRange = activeSemConfigs.some((cfg) => {
            if (cfg.programme && stuProg) {
              const cProg = normClean(cfg.programme);
              if (!(cProg === stuProg || cProg.includes(stuProg) || stuProg.includes(cProg))) return false;
            }
            const cfgBatches = Array.isArray(cfg.batch) ? cfg.batch : cfg.batch ? [cfg.batch] : [];
            if (cfgBatches.length === 0) return true;
            return cfgBatches.some((b) => {
              const cb = normClean(b);
              return cb === stuBatch || cb.includes(stuBatch) || stuBatch.includes(cb);
            });
          });
          if (!batchInActiveRange) return false;
        }
        if (Array.isArray(s.sections) && s.sections.length > 0 && stuSec) {
          const secMatch = s.sections.some((sec) => normClean(sec) === stuSec);
          if (!secMatch) return false;
        }
        if (s.surveyType === "co") {
          if (currentSemAndAy.semNum && s.semester) {
            const sSem = String(s.semester).match(/\d+/)?.[0] || "";
            if (sSem && sSem !== currentSemAndAy.semNum) return false;
          }
          const normSubj = normClean(s.subjectCode);
          if (restrictedEnrolCodes.has(normSubj) && enrolledCodesSet && !enrolledCodesSet.has(normSubj)) {
            return false;
          }
        }
        return true;
      })
      .map((s) => {
        if (s.surveyType === "feedback") {
          const subjects = s.subjectCode
            ? [{ subjectCode: s.subjectCode, subjectName: s.subjectName || s.subjectCode, facultyName: "" }]
            : getSubjectsForFeedbackSurvey(s);
          const completedCount = subjects.filter((sub) =>
            submittedKeys.has(`${s.id}:::${normClean(sub.subjectCode)}`)
          ).length;
          const isFullyDone = subjects.length > 0 && completedCount === subjects.length;
          return { ...s, resolvedSubjects: subjects, completedCount, isFullyDone };
        }
        const isDone = submittedKeys.has(s.id);
        return { ...s, isFullyDone: isDone };
      })
      .filter((s) => s.isActive || s.isFullyDone);
  }, [
    allSurveys,
    studentMeta,
    submittedKeys,
    restrictedEnrolCodes,
    enrolledCodesSet,
    getSubjectsForFeedbackSurvey,
  ]);

  const displayedSurveys = useMemo(() => {
    if (filterTab === "pending") return studentSurveys.filter((s) => !s.isFullyDone);
    if (filterTab === "completed") return studentSurveys.filter((s) => s.isFullyDone);
    return studentSurveys;
  }, [studentSurveys, filterTab]);

  // Open Survey Runner (for CO or for a specific Subject of Feedback)
  const handleOpenSurvey = (survey, subjectCtx = null) => {
    if (survey.surveyType === "feedback" && subjectCtx) {
      const lockKey = `${survey.id}:::${normClean(subjectCtx.subjectCode)}`;
      if (submittedKeys.has(lockKey)) {
        showToast(`You have already submitted feedback for ${subjectCtx.subjectCode}.`, "error");
        return;
      }
    } else if (submittedKeys.has(survey.id)) {
      showToast("You have already submitted this survey.", "error");
      return;
    }

    if (!survey.isActive) {
      showToast("This survey is currently closed.", "error");
      return;
    }
    setActiveSurvey(survey);
    setActiveSubjectCtx(subjectCtx);
    setAnswers({});
    setValidationErrors({});
  };

  const setAnswerValue = (qId, val) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }));
    setValidationErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
  };

  const toggleMultiOption = (qId, opt) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[qId]) ? prev[qId] : [];
      const next = current.includes(opt) ? current.filter((x) => x !== opt) : [...current, opt];
      return { ...prev, [qId]: next };
    });
    setValidationErrors((prev) => {
      if (!prev[qId]) return prev;
      const next = { ...prev };
      delete next[qId];
      return next;
    });
  };

  // Course-Type & Regulation Filtering for Feedback Survey Questions
  const studentRegulation = useMemo(() => {
    if (!studentMeta) return "";
    const stuProg = formatProgrammeKey(studentMeta.programme) || studentMeta.programme;
    return getRegulationForBatch(stuProg, studentMeta.batch) || "";
  }, [studentMeta, getRegulationForBatch]);

  const doesQuestionMatchSubject = useCallback((q, subjectCtx) => {
    const targetTypes = Array.isArray(q.courseTypes) ? q.courseTypes : [];
    if (targetTypes.length === 0) return true; // Applies to All Course Types
    const subjType = subjectCtx?.courseType || "";
    const subjClean = normClean(subjType);
    const stuRegClean = normClean(studentRegulation);

    return targetTypes.some((token) => {
      const str = String(token || "");
      if (str.includes(":::")) {
        const [tReg, tType] = str.split(":::");
        const regClean = normClean(tReg);
        const typeClean = normClean(tType);
        const regMatches = !stuRegClean || !regClean || regClean.includes(stuRegClean) || stuRegClean.includes(regClean);
        const typeMatches = !subjClean || typeClean === subjClean || typeClean.includes(subjClean) || subjClean.includes(typeClean);
        return regMatches && typeMatches;
      }
      if (!subjClean) return true;
      const tClean = normClean(str);
      return tClean === subjClean || tClean.includes(subjClean) || subjClean.includes(tClean);
    });
  }, [studentRegulation]);

  const visibleQuestions = useMemo(() => {
    if (!activeSurvey) return [];
    const qs = activeSurvey.questions || [];
    if (activeSurvey.surveyType !== "feedback") return qs;
    return qs.filter((q) => doesQuestionMatchSubject(q, activeSubjectCtx));
  }, [activeSurvey, activeSubjectCtx, doesQuestionMatchSubject]);

  const groupedVisibleQuestions = useMemo(() => {
    const groups = [];
    const map = {};
    visibleQuestions.forEach((q) => {
      const hTitle = q.headingTitle || "";
      const hKey = hTitle || "__default__";
      if (!map[hKey]) {
        map[hKey] = { title: hTitle, questions: [] };
        groups.push(map[hKey]);
      }
      map[hKey].questions.push(q);
    });
    return groups;
  }, [visibleQuestions]);

  // Validate & Submit
  const handleSubmitSurvey = async (e) => {
    e.preventDefault();
    if (!activeSurvey || !currentUid) return;

    const errors = {};
    visibleQuestions.forEach((q) => {
      if (!q.required) return;
      const val = answers[q.id];
      if (q.type === "multiple_ans") {
        if (!Array.isArray(val) || val.length === 0) {
          errors[q.id] = "Please select at least one option.";
        }
      } else if (q.type === "co_rating" || q.type === "rating") {
        if (val === undefined || val === null || val === "") {
          errors[q.id] = "Please select a rating.";
        }
      } else {
        if (!val || !String(val).trim()) {
          errors[q.id] = "This field is required.";
        }
      }
    });

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      showToast("Please answer all required (*) questions before submitting.", "error");
      return;
    }

    setSubmitting(true);
    try {
      const isFeedback = activeSurvey.surveyType === "feedback";
      const subjCode = activeSubjectCtx?.subjectCode || activeSurvey.subjectCode || "";
      const lockId =
        isFeedback && subjCode
          ? `${activeSurvey.id}_${currentUid}_${sanitizeKey(subjCode)}`
          : `${activeSurvey.id}_${currentUid}`;

      const lockRef = doc(db, "survey_locks", lockId);
      const lockSnap = await getDoc(lockRef);
      if (lockSnap.exists()) {
        showToast("You have already submitted this survey!", "error");
        setActiveSurvey(null);
        setActiveSubjectCtx(null);
        setSubmitting(false);
        return;
      }

      await setDoc(lockRef, {
        surveyId: activeSurvey.id,
        studentUid: currentUid,
        subjectCode: isFeedback ? subjCode : "",
        regNo: studentMeta?.regNo || "",
        submittedAt: serverTimestamp(),
      });

      const responsePayload = isFeedback
        ? {
            // STRICTLY ANONYMOUS: Zero student identifiers stored
            surveyId: activeSurvey.id,
            surveyType: "feedback",
            isAnonymous: true,
            subjectCode: subjCode,
            subjectName: activeSubjectCtx?.subjectName || subjCode,
            courseType: activeSubjectCtx?.courseType || "",
            facultyName: activeSubjectCtx?.facultyName || "",
            department: studentMeta?.department || "",
            batch: studentMeta?.batch || "",
            semester: activeSurvey.semester || currentSemAndAy.semNum || "",
            academicYear: activeSurvey.academicYear || currentSemAndAy.academicYear || "",
            section: studentMeta?.section || "",
            regulation: studentRegulation || "",
            answers,
            submittedAt: serverTimestamp(),
          }
        : {
            surveyId: activeSurvey.id,
            surveyType: "co",
            isAnonymous: false,
            studentUid: currentUid,
            regNo: studentMeta?.regNo || "",
            studentName: studentMeta?.name || "Student",
            department: studentMeta?.department || "",
            batch: studentMeta?.batch || "",
            section: studentMeta?.section || "",
            answers,
            submittedAt: serverTimestamp(),
          };

      await addDoc(collection(db, "survey_responses"), responsePayload);
      await updateDoc(doc(db, "surveys", activeSurvey.id), {
        responseCount: increment(1),
      });

      showToast(
        isFeedback && subjCode
          ? `Anonymous feedback submitted for ${subjCode}!`
          : "Survey submitted successfully!"
      );
      setActiveSurvey(null);
      setActiveSubjectCtx(null);
      setAnswers({});
    } catch (err) {
      console.error("Error submitting survey:", err);
      showToast("Failed to submit survey. Please try again.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-[65vh] items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-indigo-600" />
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-2 sm:px-4 space-y-4 sm:space-y-6 pb-12 overflow-x-hidden">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl border backdrop-blur-md ${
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

      {/* ==================== ACTIVE SURVEY FORM RUNNER ==================== */}
      {activeSurvey ? (
        <form onSubmit={handleSubmitSurvey} className="w-full max-w-2xl mx-auto space-y-4">
          <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200 px-4 py-3 shadow-sm">
            <button
              type="button"
              onClick={() => {
                setActiveSurvey(null);
                setActiveSubjectCtx(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Surveys
            </button>
            <span className="text-[11px] sm:text-xs font-semibold text-rose-600">* Required</span>
          </div>

          {/* Form Header */}
          <div className="overflow-hidden rounded-2xl sm:rounded-3xl bg-white border border-slate-200 shadow-sm">
            <div
              className={`h-2.5 sm:h-3 w-full ${
                activeSurvey.surveyType === "co"
                  ? "bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500"
                  : "bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-500"
              }`}
            />
            <div className="p-4 sm:p-7 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-indigo-700 break-words">
                  {activeSubjectCtx
                    ? `${activeSubjectCtx.subjectCode} — ${activeSubjectCtx.subjectName}`
                    : `${activeSurvey.subjectCode} — ${activeSurvey.subjectName}`}
                </span>
                {activeSubjectCtx?.courseType && (
                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-amber-800">
                    {activeSubjectCtx.courseType}
                  </span>
                )}
                {activeSubjectCtx?.facultyName && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-slate-700">
                    Faculty: {activeSubjectCtx.facultyName}
                  </span>
                )}
                {activeSurvey.surveyType === "feedback" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-violet-700">
                    <ShieldCheck className="h-3.5 w-3.5" /> 100% Anonymous Feedback
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-emerald-700">
                    <Target className="h-3.5 w-3.5" /> CO Attainment (0–3 Rating)
                  </span>
                )}
              </div>
              <h1 className="text-lg sm:text-2xl font-extrabold text-slate-900 break-words">
                {activeSurvey.title}
              </h1>
              {activeSurvey.description && (
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{activeSurvey.description}</p>
              )}
            </div>
          </div>

          {/* Grouped Questions (by Heading + Course Type Filtered) */}
          {(() => {
            let runningIdx = 0;
            return groupedVisibleQuestions.map((grp, gIdx) => (
              <div key={gIdx} className="space-y-4">
                {grp.title && (
                  <div className="rounded-2xl bg-gradient-to-r from-violet-50 to-indigo-50 border border-violet-200 px-5 py-3 flex items-center justify-between">
                    <h2 className="text-sm sm:text-base font-extrabold text-violet-950">
                      {grp.title}
                    </h2>
                    <span className="text-[11px] font-bold text-violet-700">
                      {grp.questions.length} Question{grp.questions.length > 1 ? "s" : ""}
                    </span>
                  </div>
                )}
                {grp.questions.map((q) => {
                  const idx = runningIdx++;
                  const hasErr = Boolean(validationErrors[q.id]);
                  const val = answers[q.id];

            return (
              <div
                key={q.id}
                className={`rounded-2xl bg-white border p-4 sm:p-6 shadow-sm space-y-3.5 transition-all ${
                  hasErr ? "border-rose-400 ring-2 ring-rose-500/20" : "border-slate-200"
                }`}
              >
                <div className="space-y-1">
                  {q.coCode && (
                    <span className="inline-block rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800 mr-2">
                      {q.coCode}
                    </span>
                  )}
                  <span className="text-sm sm:text-base font-bold text-slate-900">
                    {idx + 1}. {q.text}
                    {q.required && <span className="text-rose-500 ml-1">*</span>}
                  </span>
                </div>

                {q.type === "short_para" && (
                  <input
                    type="text"
                    value={val || ""}
                    onChange={(e) => setAnswerValue(q.id, e.target.value)}
                    placeholder="Type your short answer..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
                  />
                )}

                {q.type === "long_para" && (
                  <textarea
                    rows={4}
                    value={val || ""}
                    onChange={(e) => setAnswerValue(q.id, e.target.value)}
                    placeholder="Write your detailed response..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
                  />
                )}

                {q.type === "rating" && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                      {[1, 2, 3, 4, 5].map((star) => {
                        const active = Number(val) >= star;
                        return (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setAnswerValue(q.id, Number(val) === star ? "" : star)}
                            className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-2xl border transition-all ${
                              active
                                ? "border-amber-400 bg-amber-50 text-amber-500 scale-105 shadow-sm"
                                : "border-slate-200 bg-white text-slate-300 hover:border-amber-300 hover:text-amber-400"
                            }`}
                          >
                            <Star className={`h-5 w-5 ${active ? "fill-amber-400" : ""}`} />
                          </button>
                        );
                      })}
                      {val ? (
                        <div className="flex items-center gap-2 ml-1">
                          <span className="text-xs font-bold text-amber-600">
                            {val} / 5 ({["", "Poor", "Fair", "Good", "Very Good", "Excellent"][Number(val)]})
                          </span>
                          <button
                            type="button"
                            onClick={() => setAnswerValue(q.id, "")}
                            className="rounded-lg bg-slate-100 hover:bg-rose-50 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-rose-600 transition-colors"
                          >
                            Clear
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <p className="text-[11px] font-medium text-slate-500 bg-slate-50 border border-slate-200/70 rounded-xl px-3 py-1.5 inline-block">
                      5 = Excellent, 4 = Very Good, 3 = Good, 2 = Fair, 1 = Poor.
                    </p>
                  </div>
                )}

                {q.type === "co_rating" && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    {CO_SCALE_OPTIONS.map((opt) => {
                      const selected = val === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setAnswerValue(q.id, selected ? "" : opt.value)}
                          className={`rounded-2xl border-2 p-3 text-center transition-all ${
                            selected
                              ? opt.activeCls
                              : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                          }`}
                        >
                          <div className="text-xl font-black">{opt.title}</div>
                          <div className="text-[11px] font-semibold opacity-90">{opt.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {q.type === "single_ans" && (
                  <div className="space-y-2 pt-1">
                    {(q.options || []).map((opt, optIdx) => {
                      const selected = val === opt;
                      return (
                        <button
                          key={optIdx}
                          type="button"
                          onClick={() => setAnswerValue(q.id, selected ? "" : opt)}
                          className={`w-full flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-medium transition-all ${
                            selected
                              ? "border-indigo-500 bg-indigo-50/70 text-indigo-900 font-semibold"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full border-2 shrink-0 ${
                              selected ? "border-indigo-600" : "border-slate-300"
                            }`}
                          >
                            {selected && <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                    {val && (
                      <div className="pt-0.5 text-right">
                        <button
                          type="button"
                          onClick={() => setAnswerValue(q.id, "")}
                          className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 transition-colors"
                        >
                          Clear selection
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {q.type === "multiple_ans" && (
                  <div className="space-y-2 pt-1">
                    {(q.options || []).map((opt, optIdx) => {
                      const selected = Array.isArray(val) && val.includes(opt);
                      return (
                        <button
                          key={optIdx}
                          type="button"
                          onClick={() => toggleMultiOption(q.id, opt)}
                          className={`w-full flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-medium transition-all ${
                            selected
                              ? "border-indigo-500 bg-indigo-50/70 text-indigo-900 font-semibold"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-md border-2 ${
                              selected
                                ? "border-indigo-600 bg-indigo-600 text-white"
                                : "border-slate-300 bg-white"
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {hasErr && (
                  <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5" />
                    {validationErrors[q.id]}
                  </p>
                )}
              </div>
                  );
                })}
              </div>
            ));
          })()}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setActiveSurvey(null);
                setActiveSubjectCtx(null);
              }}
              className="w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 text-center"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-7 py-3 text-sm font-bold text-white shadow-lg hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Submit Response
            </button>
          </div>
        </form>
      ) : (
        /* ==================== SURVEY LIST VIEW ==================== */
        <>
          <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-br from-[#120c7a] via-[#1e1b99] to-[#312e81] p-5 sm:p-7 text-white shadow-xl">
            <div className="absolute -right-10 -top-10 h-48 w-48 rounded-full bg-white/10 blur-3xl" />
            <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  STUDENT SURVEY PORTAL
                </div>
                <h1 className="text-xl sm:text-3xl font-extrabold">
                  Course Feedback & CO Surveys
                </h1>
                <p className="text-xs sm:text-sm text-indigo-100/90 break-words">
                  {studentMeta?.programme ? formatProgDisplay(studentMeta.programme) : ""}{" "}
                  {studentMeta?.department ? `• ${studentMeta.department}` : ""}{" "}
                  {studentMeta?.batch ? `• Batch ${studentMeta.batch}` : ""}{" "}
                  {studentMeta?.section ? `• Sec ${studentMeta.section}` : ""}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:flex gap-2.5 sm:gap-3">
                <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-2.5 text-center">
                  <div className="text-xl font-black">
                    {studentSurveys.filter((s) => !s.isFullyDone).length}
                  </div>
                  <div className="text-[11px] text-indigo-200 uppercase font-semibold">Pending</div>
                </div>
                <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-2.5 text-center">
                  <div className="text-xl font-black">
                    {studentSurveys.filter((s) => s.isFullyDone).length}
                  </div>
                  <div className="text-[11px] text-indigo-200 uppercase font-semibold">Completed</div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-sm w-full sm:w-auto">
            {[
              { id: "pending", label: "Pending" },
              { id: "completed", label: "Submitted" },
              { id: "all", label: "All" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterTab(t.id)}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-bold transition-all text-center ${
                  filterTab === t.id
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {displayedSurveys.length === 0 ? (
            <div className="rounded-3xl bg-white border border-slate-200 p-14 text-center">
              <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-600">
                {filterTab === "pending"
                  ? "You're all caught up! No pending surveys right now."
                  : "No surveys found in this category."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {displayedSurveys.map((s) => {
                const isCo = s.surveyType === "co";

                if (!isCo) {
                  // Multi-subject Feedback Survey Card
                  const subjects = s.resolvedSubjects || [];
                  const totalSubj = subjects.length;
                  const doneCount = s.completedCount || 0;

                  return (
                    <div
                      key={s.id}
                      className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 border border-violet-200 px-3 py-1 text-[11px] font-bold text-violet-700">
                              <MessageSquareHeart className="h-3.5 w-3.5" />
                              Anonymous Course Feedback
                            </span>
                            {s.isFullyDone ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
                                <CheckCircle2 className="h-3.5 w-3.5" /> All Subjects Submitted
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-700">
                                {doneCount} / {totalSubj} Subjects Completed
                              </span>
                            )}
                          </div>
                          <h3 className="text-lg font-extrabold text-slate-900">{s.title}</h3>
                          {s.description && (
                            <p className="text-xs text-slate-500">{s.description}</p>
                          )}
                        </div>
                      </div>

                      {subjects.length === 0 ? (
                        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-500">
                          No subjects found for your semester configuration.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {subjects.map((sub) => {
                            const subDone = submittedKeys.has(
                              `${s.id}:::${normClean(sub.subjectCode)}`
                            );
                            return (
                              <div
                                key={sub.subjectCode}
                                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all ${
                                  subDone
                                    ? "border-emerald-200 bg-emerald-50/40"
                                    : "border-slate-200 bg-slate-50/50 hover:border-violet-400 hover:bg-white"
                                }`}
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700">
                                        <BookOpen className="h-3 w-3" />
                                        {sub.subjectCode}
                                      </span>
                                      {sub.courseType && (
                                        <span className="rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                          {sub.courseType}
                                        </span>
                                      )}
                                    </div>
                                    {subDone && (
                                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-xs font-bold text-slate-900 line-clamp-2">
                                    {sub.subjectName}
                                  </div>
                                  {sub.facultyName && (
                                    <div className="text-[11px] text-slate-500">
                                      Faculty: {sub.facultyName}
                                    </div>
                                  )}
                                </div>

                                {subDone ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                    <Lock className="h-3 w-3" /> Feedback Submitted
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenSurvey(s, sub)}
                                    className="w-full rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white hover:bg-violet-700 transition-colors shadow-xs"
                                  >
                                    Fill Feedback →
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                // Single-Subject CO Survey Card
                const isDone = s.isFullyDone;
                return (
                  <div
                    key={s.id}
                    className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-indigo-300 transition-all"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-bold text-emerald-700">
                          <Target className="h-3.5 w-3.5" /> CO Survey (0–3)
                        </span>
                        {isDone ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Submitted
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-700">
                            Action Required
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-extrabold text-slate-900">{s.title}</h3>
                      <p className="text-xs font-semibold text-indigo-600">
                        {s.subjectCode} — {s.subjectName} • {s.questions?.length || 0} COs • Sem {s.semester}
                      </p>
                    </div>

                    {isDone ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 shrink-0">
                        <Lock className="h-3.5 w-3.5" /> Already Submitted
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenSurvey(s)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 shadow-sm shrink-0"
                      >
                        Start CO Survey
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
