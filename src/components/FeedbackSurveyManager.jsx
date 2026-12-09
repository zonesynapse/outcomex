import { useState, useEffect, useMemo, useCallback } from "react";
import { auth, db } from "../firebase";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { formatProgrammeKey } from "../lib/utils";
import {
  MessageSquareHeart,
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
  Send,
  Save,
  Edit2,
  Eye,
  BarChart3,
  Users,
  Lock,
  Unlock,
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  BookOpen,
  Layers,
  ChevronDown,
  ChevronUp,
  Download,
} from "lucide-react";

const normClean = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

const QUESTION_TYPES = [
  { id: "short_para", label: "Short Answer", icon: Type },
  { id: "long_para", label: "Long Paragraph", icon: AlignLeft },
  { id: "rating", label: "Star Rating (1–5)", icon: Star },
  { id: "single_ans", label: "Single Answer", icon: CircleDot },
  { id: "multiple_ans", label: "Multiple Answer", icon: CheckSquare },
];

const createEmptyQuestion = (idx = 1, headingId = "h_1") => ({
  id: `fq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  headingId,
  text: "",
  type: "rating",
  options: ["Option 1", "Option 2"],
  courseTypes: [], // empty = inherit from heading (or All if heading is also empty)
  required: true,
  order: idx,
});

const createEmptyHeading = (idx = 1) => ({
  id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  title: `Section ${idx}: Feedback Questions`,
  courseTypes: [], // empty = All Course Types
});

export default function FeedbackSurveyManager({
  canCreate = false,
  canViewResponses = true,
  defaultProgramme = "",
  defaultDepartment = "",
  roleLabel = "HOD",
  onClose = null,
}) {
  const [isExpanded, setIsExpanded] = useState(true);
  const [surveys, setSurveys] = useState([]);
  const [loadingSurveys, setLoadingSurveys] = useState(true);
  const [activeSemConfigs, setActiveSemConfigs] = useState([]);
  const [courseTypesByReg, setCourseTypesByReg] = useState([
    { regKey: "Default", regLabel: "Default", types: ["Theory", "Laboratory", "Integrated", "Project Work"] },
  ]);

  // Mode: "list" | "builder" | "responses"
  const [mode, setMode] = useState("list");
  const [toast, setToast] = useState(null);

  // Builder State (Auto-targets all active batches in semester_config for HOD / AC's department)
  const [editingSurveyId, setEditingSurveyId] = useState(null);

  // Listen to semester_config & course_type_configs (segregated by Regulation)
  useEffect(() => {
    const unsubSem = onSnapshot(collection(db, "semester_config"), (snap) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const active = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((cfg) => {
          if (!cfg.startDate || !cfg.endDate) return false;
          const s = new Date(cfg.startDate + "T00:00:00");
          const e = new Date(cfg.endDate + "T00:00:00");
          return today >= s && today <= e;
        });
      setActiveSemConfigs(active);
    });

    const unsubCt = onSnapshot(collection(db, "course_type_configs"), (snap) => {
      const groups = [];
      snap.forEach((d) => {
        const val = d.data();
        const typesSet = new Set();
        if (Array.isArray(val)) {
          val.forEach((t) => typeof t === "string" && t.trim() && typesSet.add(t.trim()));
        } else if (val && typeof val === "object") {
          Object.values(val).forEach((t) => typeof t === "string" && t.trim() && typesSet.add(t.trim()));
        }
        if (typesSet.size > 0) {
          const regLabel = d.id.replace(/_/g, " ").replace(/\s*-\s*/g, " - ").replace(/\s+/g, " ").trim();
          groups.push({
            regKey: d.id,
            regLabel,
            types: Array.from(typesSet),
          });
        }
      });
      groups.sort((a, b) => a.regLabel.localeCompare(b.regLabel));
      if (groups.length > 0) {
        setCourseTypesByReg(groups);
      }
    });

    return () => {
      unsubSem();
      unsubCt();
    };
  }, []);

  const activeBatchesSummary = useMemo(() => {
    const progClean = normClean(defaultProgramme);
    const matching = activeSemConfigs.filter((cfg) => {
      if (!progClean || !cfg.programme) return true;
      const cProg = normClean(cfg.programme);
      return cProg === progClean || cProg.includes(progClean) || progClean.includes(cProg);
    });
    const list = matching.length > 0 ? matching : activeSemConfigs;
    const batchesSet = new Set();
    const aySet = new Set();
    const semTypesSet = new Set();
    list.forEach((cfg) => {
      const bs = Array.isArray(cfg.batch) ? cfg.batch : cfg.batch ? [cfg.batch] : [];
      bs.forEach((b) => b && batchesSet.add(b));
      if (cfg.academicYear) aySet.add(cfg.academicYear);
      if (cfg.semesterType) semTypesSet.add(cfg.semesterType);
    });
    return {
      batches: Array.from(batchesSet).sort(),
      academicYears: Array.from(aySet),
      semesterTypes: Array.from(semTypesSet),
    };
  }, [activeSemConfigs, defaultProgramme]);
  const [surveyTitle, setSurveyTitle] = useState("End-of-Semester Course Feedback Survey");
  const [surveyDescription, setSurveyDescription] = useState(
    "Please submit your honest anonymous feedback for each of your subjects in this semester."
  );
  const [formHeadings, setFormHeadings] = useState([
    { id: "h_1", title: "Section 1: Course & Teaching Feedback", courseTypes: [] },
  ]);
  const [questions, setQuestions] = useState([
    {
      ...createEmptyQuestion(1, "h_1"),
      text: "How clear and effective was the faculty's teaching and explanation of concepts?",
      type: "rating",
    },
    {
      ...createEmptyQuestion(2, "h_1"),
      text: "Were course materials, notes, and assessments helpful for your learning?",
      type: "single_ans",
      options: ["Very Helpful", "Helpful", "Moderate", "Needs Improvement"],
    },
  ]);
  const [activeQuestionId, setActiveQuestionId] = useState(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  // Responses State (Multi-level Segregation)
  const [selectedSurvey, setSelectedSurvey] = useState(null);
  const [responses, setResponses] = useState([]);
  const [loadingResponses, setLoadingResponses] = useState(false);
  const [respDeptFilter, setRespDeptFilter] = useState("ALL");
  const [respBatchFilter, setRespBatchFilter] = useState("ALL");
  const [respSemFilter, setRespSemFilter] = useState("ALL");
  const [respCourseTypeFilter, setRespCourseTypeFilter] = useState("ALL");
  const [breakdownMode, setBreakdownMode] = useState("subject"); // "subject" | "faculty"
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [facultyFilter, setFacultyFilter] = useState("ALL");
  const [responseTab, setResponseTab] = useState("summary"); // "summary" | "individual"

  const showToast = useCallback((msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  // Listen to Feedback Surveys
  useEffect(() => {
    setLoadingSurveys(true);
    const q = query(collection(db, "surveys"), where("surveyType", "==", "feedback"));
    const unsub = onSnapshot(
      q,
      (snap) => {
        let list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

        if (defaultDepartment) {
          const defClean = normClean(defaultDepartment);
          list = list.filter((s) => {
            const sDept = normClean(s.department);
            return !sDept || sDept === "all" || sDept.includes(defClean) || defClean.includes(sDept);
          });
        }
        setSurveys(list);
        setLoadingSurveys(false);
      },
      (err) => {
        console.error("Error loading feedback surveys:", err);
        setLoadingSurveys(false);
      }
    );
    return () => unsub();
  }, [defaultDepartment]);

  // Heading & Question Builder Helpers
  const addHeading = () => {
    const newH = createEmptyHeading(formHeadings.length + 1);
    setFormHeadings((prev) => [...prev, newH]);
    const newQ = createEmptyQuestion(questions.length + 1, newH.id);
    setQuestions((prev) => [...prev, newQ]);
    setActiveQuestionId(newQ.id);
  };

  const updateHeading = (hId, patch) => {
    setFormHeadings((prev) => prev.map((h) => (h.id === hId ? { ...h, ...patch } : h)));
  };

  const toggleHeadingCourseType = (hId, cType) => {
    setFormHeadings((prev) =>
      prev.map((h) => {
        if (h.id !== hId) return h;
        const cur = h.courseTypes || [];
        const next = cur.includes(cType) ? cur.filter((t) => t !== cType) : [...cur, cType];
        return { ...h, courseTypes: next };
      })
    );
  };

  const removeHeading = (hId) => {
    if (formHeadings.length <= 1) {
      showToast("Feedback survey must have at least 1 heading.", "error");
      return;
    }
    const remainingQs = questions.filter((q) => (q.headingId || formHeadings[0].id) !== hId);
    if (remainingQs.length === 0) {
      showToast("Survey must keep at least 1 question.", "error");
      return;
    }
    setFormHeadings((prev) => prev.filter((h) => h.id !== hId));
    setQuestions(remainingQs);
  };

  const addQuestion = (headingId = formHeadings[0]?.id || "h_1") => {
    const q = createEmptyQuestion(questions.length + 1, headingId);
    setQuestions((prev) => [...prev, q]);
    setActiveQuestionId(q.id);
  };

  const toggleQuestionCourseType = (qId, cType) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        const cur = q.courseTypes || [];
        const next = cur.includes(cType) ? cur.filter((t) => t !== cType) : [...cur, cType];
        return { ...q, courseTypes: next };
      })
    );
  };

  const updateQuestion = (id, patch) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const duplicateQuestion = (idx) => {
    const src = questions[idx];
    const clone = {
      ...src,
      id: `fq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      options: src.options ? [...src.options] : [],
    };
    const next = [...questions];
    next.splice(idx + 1, 0, clone);
    setQuestions(next);
    setActiveQuestionId(clone.id);
  };

  const removeQuestion = (id) => {
    if (questions.length <= 1) {
      showToast("Feedback survey must have at least 1 question.", "error");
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

  const handleStartNewBuilder = () => {
    setEditingSurveyId(null);
    setSurveyTitle("End-of-Semester Course Feedback Survey");
    setSurveyDescription(
      "Please submit your honest anonymous feedback for each of your subjects in this semester."
    );
    const defaultH = { id: "h_1", title: "Section 1: Course & Teaching Feedback", courseTypes: [] };
    setFormHeadings([defaultH]);
    const q1 = {
      ...createEmptyQuestion(1, defaultH.id),
      text: "How clear and effective was the faculty's teaching and explanation of concepts?",
      type: "rating",
    };
    const q2 = {
      ...createEmptyQuestion(2, defaultH.id),
      text: "Were course materials, notes, and assessments helpful for your learning?",
      type: "single_ans",
      options: ["Very Helpful", "Helpful", "Moderate", "Needs Improvement"],
    };
    setQuestions([q1, q2]);
    setActiveQuestionId(q1.id);
    setIsExpanded(true);
    setMode("builder");
  };

  const handleEditDraft = (survey) => {
    setEditingSurveyId(survey.id);
    setSurveyTitle(survey.title || "");
    setSurveyDescription(survey.description || "");
    const loadedHeadings =
      Array.isArray(survey.headings) && survey.headings.length > 0
        ? survey.headings
        : [{ id: "h_1", title: "Section 1: Course & Teaching Feedback", courseTypes: [] }];
    setFormHeadings(loadedHeadings);
    const loadedQs =
      Array.isArray(survey.questions) && survey.questions.length > 0
        ? survey.questions.map((q) => ({
            ...q,
            headingId: q.headingId || loadedHeadings[0].id,
            courseTypes: Array.isArray(q.courseTypes) ? q.courseTypes : [],
          }))
        : [createEmptyQuestion(1, loadedHeadings[0].id)];
    setQuestions(loadedQs);
    setActiveQuestionId(loadedQs[0]?.id || null);
    setIsExpanded(true);
    setMode("builder");
  };

  // Save Draft or Publish 1-Time Multi-Subject Feedback Survey
  const handleSaveOrPublish = async (asDraft = false) => {
    if (!asDraft) {
      if (!surveyTitle.trim()) {
        showToast("Please enter a feedback survey title.", "error");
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
    }

    if (asDraft) setSavingDraft(true);
    else setPublishing(true);

    try {
      const user = auth.currentUser;
      const headingMap = Object.fromEntries(formHeadings.map((h) => [h.id, h]));
      const fallbackH = formHeadings[0] || { id: "h_1", title: "General", courseTypes: [] };
      let globalOrder = 0;
      const orderedQuestions = [];
      formHeadings.forEach((h) => {
        questions
          .filter((q) => (q.headingId || fallbackH.id) === h.id)
          .forEach((q) => {
            globalOrder += 1;
            const parentH = headingMap[q.headingId] || h;
            const effectiveCourseTypes = asDraft
              ? q.courseTypes || []
              : Array.isArray(q.courseTypes) && q.courseTypes.length > 0
              ? q.courseTypes
              : parentH.courseTypes || [];
            orderedQuestions.push({
              ...q,
              headingId: parentH.id,
              headingTitle: parentH.title,
              courseTypes: effectiveCourseTypes,
              order: globalOrder,
              options:
                q.type === "single_ans" || q.type === "multiple_ans"
                  ? (q.options || []).map((o) => o.trim())
                  : [],
            });
          });
      });

      const payload = {
        title: surveyTitle.trim() || "Untitled Draft Feedback Survey",
        description: surveyDescription.trim(),
        surveyType: "feedback",
        status: asDraft ? "draft" : "published",
        isMultiSubject: true,
        isAnonymous: true,
        isActive: !asDraft,
        createdBy: user?.uid || "",
        createdByName: user?.displayName || user?.email || roleLabel,
        createdByRole: roleLabel,
        progKey: defaultProgramme ? formatProgrammeKey(defaultProgramme) || defaultProgramme : "",
        programme: defaultProgramme || "",
        department: defaultDepartment || "",
        batch: "",
        academicYear: "",
        semester: "",
        sections: [],
        targetActiveSemesterRange: true,
        headings: formHeadings.map((h, hIdx) => ({ ...h, order: hIdx + 1 })),
        questions: orderedQuestions,
        updatedAt: serverTimestamp(),
      };

      if (editingSurveyId) {
        await updateDoc(doc(db, "surveys", editingSurveyId), payload);
      } else {
        await addDoc(collection(db, "surveys"), {
          ...payload,
          responseCount: 0,
          createdAt: serverTimestamp(),
        });
      }

      if (asDraft) {
        showToast("Draft saved! You can continue editing it anytime.");
      } else {
        showToast("Feedback Survey published! Students will answer it for each of their subjects.");
      }
      setEditingSurveyId(null);
      setMode("list");
    } catch (err) {
      console.error("Failed to save/publish feedback survey:", err);
      showToast(asDraft ? "Failed to save draft." : "Failed to publish feedback survey.", "error");
    } finally {
      setSavingDraft(false);
      setPublishing(false);
    }
  };

  const handleToggleActive = async (survey) => {
    try {
      await updateDoc(doc(db, "surveys", survey.id), { isActive: !survey.isActive });
      showToast(survey.isActive ? "Feedback survey closed." : "Feedback survey reopened.");
    } catch (err) {
      showToast("Failed to update status.", "error");
    }
  };

  const handleDeleteSurvey = async (survey) => {
    if (!window.confirm(`Delete "${survey.title}"?`)) return;
    try {
      await deleteDoc(doc(db, "surveys", survey.id));
      showToast("Feedback survey deleted.");
      if (selectedSurvey?.id === survey.id) {
        setMode("list");
        setSelectedSurvey(null);
      }
    } catch (err) {
      showToast("Failed to delete survey.", "error");
    }
  };

  const handleOpenResponses = async (survey) => {
    if (!canViewResponses) return;
    setSelectedSurvey(survey);
    setRespDeptFilter("ALL");
    setRespBatchFilter("ALL");
    setRespSemFilter("ALL");
    setRespCourseTypeFilter("ALL");
    setBreakdownMode("subject");
    setSubjectFilter("ALL");
    setFacultyFilter("ALL");
    setResponseTab("summary");
    setMode("responses");
    setLoadingResponses(true);
    try {
      const q = query(collection(db, "survey_responses"), where("surveyId", "==", survey.id));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => {
          const data = d.data();
          // STRICT ANONYMITY: Never expose any student identifiers
          return {
            id: d.id,
            subjectCode: data.subjectCode || "GENERAL",
            subjectName: data.subjectName || data.subjectCode || "Course Feedback",
            courseType: data.courseType || "",
            facultyName: data.facultyName || "",
            department: data.department || "",
            batch: data.batch || "",
            semester: data.semester || "",
            section: data.section || "",
            answers: data.answers || {},
            submittedAt: data.submittedAt || null,
          };
        })
        .sort((a, b) => (b.submittedAt?.toMillis?.() || 0) - (a.submittedAt?.toMillis?.() || 0));
      setResponses(list);
    } catch (err) {
      console.error("Error loading feedback responses:", err);
      showToast("Failed to load feedback responses.", "error");
    } finally {
      setLoadingResponses(false);
    }
  };

  // Available filter options derived from responses
  const responseFilterOptions = useMemo(() => {
    const depts = new Set();
    const batches = new Set();
    const sems = new Set();
    const cTypes = new Set();
    responses.forEach((r) => {
      if (r.department) depts.add(r.department);
      if (r.batch) batches.add(r.batch);
      if (r.semester) sems.add(String(r.semester));
      if (r.courseType) cTypes.add(r.courseType);
    });
    return {
      departments: Array.from(depts).sort(),
      batches: Array.from(batches).sort().reverse(),
      semesters: Array.from(sems).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0)),
      courseTypes: Array.from(cTypes).sort(),
    };
  }, [responses]);

  // Level 1-4 Filtered Responses (Department, Batch, Semester, Course Type)
  const scopedResponses = useMemo(() => {
    return responses.filter((r) => {
      if (respDeptFilter !== "ALL" && r.department !== respDeptFilter) return false;
      if (respBatchFilter !== "ALL" && r.batch !== respBatchFilter) return false;
      if (respSemFilter !== "ALL" && String(r.semester) !== respSemFilter) return false;
      if (respCourseTypeFilter !== "ALL" && r.courseType !== respCourseTypeFilter) return false;
      return true;
    });
  }, [responses, respDeptFilter, respBatchFilter, respSemFilter, respCourseTypeFilter]);

  // Subject-wise summary
  const subjectBreakdown = useMemo(() => {
    const map = {};
    const ratingQIds = new Set(
      (selectedSurvey?.questions || []).filter((q) => q.type === "rating").map((q) => q.id)
    );
    scopedResponses.forEach((r) => {
      const key = r.subjectCode || "GENERAL";
      if (!map[key]) {
        map[key] = {
          subjectCode: key,
          subjectName: r.subjectName || key,
          courseType: r.courseType || "",
          batches: new Set(),
          semesters: new Set(),
          facultyNames: new Set(),
          count: 0,
          ratingSum: 0,
          ratingCount: 0,
        };
      }
      map[key].count++;
      if (r.facultyName) map[key].facultyNames.add(r.facultyName);
      if (r.batch) map[key].batches.add(r.batch);
      if (r.semester) map[key].semesters.add(String(r.semester));
      if (!map[key].courseType && r.courseType) map[key].courseType = r.courseType;
      ratingQIds.forEach((qId) => {
        const val = Number(r.answers?.[qId]);
        if (!isNaN(val) && val > 0) {
          map[key].ratingSum += val;
          map[key].ratingCount++;
        }
      });
    });
    return Object.values(map)
      .map((item) => ({
        ...item,
        facultyDisplay: Array.from(item.facultyNames).join(", "),
        batchDisplay: Array.from(item.batches).join(", "),
        semDisplay: Array.from(item.semesters).join(", "),
        avgRating: item.ratingCount ? (item.ratingSum / item.ratingCount).toFixed(2) : null,
      }))
      .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  }, [scopedResponses, selectedSurvey]);

  // Faculty-wise summary
  const facultyBreakdown = useMemo(() => {
    const map = {};
    const ratingQIds = new Set(
      (selectedSurvey?.questions || []).filter((q) => q.type === "rating").map((q) => q.id)
    );
    scopedResponses.forEach((r) => {
      const fName = r.facultyName || "Unassigned / General";
      if (!map[fName]) {
        map[fName] = {
          facultyName: fName,
          subjects: new Set(),
          count: 0,
          ratingSum: 0,
          ratingCount: 0,
        };
      }
      map[fName].count++;
      if (r.subjectCode) map[fName].subjects.add(r.subjectCode);
      ratingQIds.forEach((qId) => {
        const val = Number(r.answers?.[qId]);
        if (!isNaN(val) && val > 0) {
          map[fName].ratingSum += val;
          map[fName].ratingCount++;
        }
      });
    });
    return Object.values(map)
      .map((item) => ({
        ...item,
        subjectsDisplay: Array.from(item.subjects).sort().join(", "),
        avgRating: item.ratingCount ? (item.ratingSum / item.ratingCount).toFixed(2) : null,
      }))
      .sort((a, b) => a.facultyName.localeCompare(b.facultyName));
  }, [scopedResponses, selectedSurvey]);

  const filteredResponses = useMemo(() => {
    return scopedResponses.filter((r) => {
      if (breakdownMode === "subject" && subjectFilter !== "ALL" && r.subjectCode !== subjectFilter) {
        return false;
      }
      if (breakdownMode === "faculty" && facultyFilter !== "ALL") {
        const fName = r.facultyName || "Unassigned / General";
        if (fName !== facultyFilter) return false;
      }
      return true;
    });
  }, [scopedResponses, breakdownMode, subjectFilter, facultyFilter]);

  // Export Anonymous Subject/Faculty Summary CSV
  const handleExportFeedbackCsv = () => {
    if (!selectedSurvey || scopedResponses.length === 0) return;
    const headers = [
      "Subject Code",
      "Subject Name",
      "Course Type",
      "Faculty Name",
      "Batch",
      "Semester",
      "Total Anonymous Submissions",
      "Overall Avg Star Rating (out of 5)",
    ];
    const rows = subjectBreakdown.map((sub) => [
      `"${sub.subjectCode}"`,
      `"${sub.subjectName}"`,
      `"${sub.courseType || "-"}"`,
      `"${sub.facultyDisplay || "-"}"`,
      `"${sub.batchDisplay || "-"}"`,
      `"${sub.semDisplay || "-"}"`,
      sub.count,
      sub.avgRating || "N/A",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(selectedSurvey.title || "Feedback").replace(/[^a-z0-9]/gi, "_")}_Summary.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-3xl bg-white border border-slate-200/90 shadow-sm overflow-hidden">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[250] flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl border backdrop-blur-md ${
            toast.type === "error"
              ? "bg-rose-950/95 text-rose-100 border-rose-500/40"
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

      {/* Section Header Bar */}
      <div className="bg-gradient-to-r from-[#120c7a] via-[#2e1065] to-[#4c1d95] px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-white">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-white/15 flex items-center justify-center border border-white/15">
            <MessageSquareHeart className="h-5 w-5 text-violet-200" />
          </div>
          <div>
            <h2 className="text-base font-extrabold tracking-tight flex items-center gap-2">
              Student Course Feedback Surveys
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold">
                100% Anonymous
              </span>
            </h2>
            <p className="text-xs text-violet-100/85">
              {canCreate && canViewResponses
                ? "Post 1 feedback form for a class — students automatically fill it for every subject. View subject-wise anonymous results."
                : canCreate
                ? "Post 1 feedback form for a class — students automatically submit it for each of their subjects."
                : "Inspect subject-wise anonymous student course feedback across departments."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {canCreate && mode === "list" && (
            <button
              type="button"
              onClick={handleStartNewBuilder}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white text-[#120c7a] px-4 py-2 text-xs font-extrabold shadow-md hover:bg-violet-50 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Create Feedback Survey
            </button>
          )}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white transition-colors"
              title="Close"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white transition-colors"
              title={isExpanded ? "Collapse" : "Expand"}
            >
              {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="p-6 space-y-6 bg-slate-50/40">
          {/* ==================== LIST VIEW ==================== */}
          {mode === "list" && (
            <>
              {loadingSurveys ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-7 w-7 animate-spin text-violet-600" />
                </div>
              ) : surveys.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white py-12 text-center space-y-3">
                  <MessageSquareHeart className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="text-sm font-semibold text-slate-600">
                    No Feedback Surveys posted yet.
                  </p>
                  {canCreate && (
                    <button
                      type="button"
                      onClick={handleStartNewBuilder}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white hover:bg-violet-700"
                    >
                      <Plus className="h-4 w-4" /> Create 1-Time Feedback Form
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {surveys.map((s) => {
                    const isDraft = s.status === "draft";
                    return (
                    <div
                      key={s.id}
                      className={`rounded-2xl border bg-white p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4 ${
                        isDraft
                          ? "border-amber-300/90 hover:border-amber-400"
                          : "border-slate-200 hover:border-violet-300"
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2.5 py-0.5 text-[11px] font-bold text-violet-700">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Anonymous • All Subjects
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              isDraft
                                ? "bg-amber-100 text-amber-800 border border-amber-200"
                                : s.isActive
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {isDraft ? "Draft" : s.isActive ? "Active" : "Closed"}
                          </span>
                        </div>

                        <h3 className="text-base font-extrabold text-slate-900 line-clamp-2">
                          {s.title}
                        </h3>

                        <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold text-slate-600">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5">
                            {s.department || "All Depts"}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5">
                            {s.batch ? `Batch ${s.batch}` : "All Batches"}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5">
                            {s.semester ? `Sem ${s.semester}` : "All Sems"}
                          </span>
                          {s.sections?.length > 0 && (
                            <span className="rounded-md bg-violet-50 text-violet-700 px-2 py-0.5">
                              Sec {s.sections.join(", ")}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-4 w-4 text-violet-600" />
                            {s.responseCount || 0} Submissions
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Layers className="h-4 w-4 text-slate-400" />
                            {s.questions?.length || 0} Qs
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          {canCreate && isDraft && (
                            <button
                              type="button"
                              onClick={() => handleEditDraft(s)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600 shadow-xs"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              Edit Draft
                            </button>
                          )}
                          {canCreate && (
                            <>
                              {!isDraft && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(s)}
                                  title={s.isActive ? "Close Survey" : "Reopen Survey"}
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                                >
                                  {s.isActive ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteSurvey(s)}
                                title="Delete Survey"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </>
                          )}
                          {canViewResponses && !isDraft && (
                            <button
                              type="button"
                              onClick={() => handleOpenResponses(s)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-700 shadow-xs"
                            >
                              <BarChart3 className="h-3.5 w-3.5" />
                              View Data
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </>
          )}

          {/* ==================== BUILDER VIEW ==================== */}
          {mode === "builder" && canCreate && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setMode("list")}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Feedback Surveys
                </button>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowPreviewModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Eye className="h-4 w-4" />
                    Preview
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft || publishing}
                    onClick={() => handleSaveOrPublish(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {savingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={publishing || savingDraft}
                    onClick={() => handleSaveOrPublish(false)}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-md hover:from-violet-700 hover:to-indigo-700 disabled:opacity-50"
                  >
                    {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Publish to All Subjects
                  </button>
                </div>
              </div>

              {/* Target Active Semester Scope & Form Header */}
              <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
                <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-3 text-xs text-violet-900 font-medium flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <BookOpen className="h-4 w-4 text-violet-700 shrink-0 mt-0.5" />
                      <span>
                        <strong>1-Time Department-Wide Form:</strong> Automatically reaches{" "}
                        <strong>all active batches</strong> configured in the current Semester Range
                        for your department (100% anonymous, per-subject).
                      </span>
                    </div>
                    {(defaultProgramme || defaultDepartment) && (
                      <span className="rounded-lg bg-white border border-violet-200 px-3 py-1 text-[11px] font-bold text-violet-800">
                        {[defaultProgramme, defaultDepartment].filter(Boolean).join(" • ")}
                      </span>
                    )}
                  </div>
                  {activeBatchesSummary.batches.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-violet-200/70">
                      <span className="text-[11px] font-bold text-violet-800">
                        Active Semester Range ({activeBatchesSummary.semesterTypes.join("/") || "Current"} {activeBatchesSummary.academicYears.join(", ")}):
                      </span>
                      {activeBatchesSummary.batches.map((b) => (
                        <span
                          key={b}
                          className="rounded-md bg-white border border-violet-200 px-2 py-0.5 text-[11px] font-bold text-violet-900"
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-1">
                  <input
                    type="text"
                    value={surveyTitle}
                    onChange={(e) => setSurveyTitle(e.target.value)}
                    placeholder="Feedback Survey Title"
                    className="w-full border-b-2 border-transparent focus:border-violet-500 bg-transparent text-xl font-extrabold text-slate-900 outline-none pb-1"
                  />
                  <textarea
                    value={surveyDescription}
                    onChange={(e) => setSurveyDescription(e.target.value)}
                    placeholder="Instructions for students..."
                    rows={2}
                    className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-2.5 text-sm text-slate-700 outline-none focus:border-violet-400 focus:bg-white"
                  />
                </div>
              </div>

              {/* Grouped Headings & Question Cards */}
              <div className="space-y-6">
                {formHeadings.map((heading, hIdx) => {
                  const headingQuestions = questions.filter(
                    (q) => (q.headingId || formHeadings[0]?.id) === heading.id
                  );
                  return (
                    <div
                      key={heading.id}
                      className="rounded-3xl border-2 border-violet-200/80 bg-white/80 p-5 sm:p-6 space-y-4 shadow-xs"
                    >
                      {/* Heading Header + Course Type Targeting */}
                      <div className="flex flex-col gap-3 pb-4 border-b border-violet-100">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
                            <span className="rounded-lg bg-violet-600 px-2.5 py-1 text-[11px] font-extrabold text-white shrink-0">
                              HEADING {hIdx + 1}
                            </span>
                            <input
                              type="text"
                              value={heading.title}
                              onChange={(e) => updateHeading(heading.id, { title: e.target.value })}
                              placeholder="Enter Heading / Section Title..."
                              className="flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm font-extrabold text-slate-900 outline-none focus:border-violet-500 focus:bg-white"
                            />
                          </div>
                          {formHeadings.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeHeading(heading.id)}
                              className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove Heading
                            </button>
                          )}
                        </div>

                        {/* Heading-level Course Type Selector (Segregated by Regulation) */}
                        <div className="space-y-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-bold text-slate-500">
                              Applies to Course Type(s):
                            </span>
                            <button
                              type="button"
                              onClick={() => updateHeading(heading.id, { courseTypes: [] })}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-all ${
                                (heading.courseTypes || []).length === 0
                                  ? "bg-violet-600 text-white border-violet-600"
                                  : "bg-white text-slate-600 border-slate-200 hover:border-violet-300"
                              }`}
                            >
                              All Course Types
                            </button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {courseTypesByReg.map((regGrp) => (
                              <div
                                key={regGrp.regKey}
                                className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5"
                              >
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                                  {regGrp.regLabel}
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {regGrp.types.map((cType) => {
                                    const token = `${regGrp.regLabel}:::${cType}`;
                                    const selected = (heading.courseTypes || []).includes(token);
                                    return (
                                      <button
                                        key={token}
                                        type="button"
                                        onClick={() => toggleHeadingCourseType(heading.id, token)}
                                        className={`rounded-lg px-2 py-0.5 text-[11px] font-bold border transition-all ${
                                          selected
                                            ? "bg-indigo-600 text-white border-indigo-600"
                                            : "bg-white text-slate-600 border-slate-200 hover:border-indigo-300"
                                        }`}
                                      >
                                        {cType}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Questions inside this Heading */}
                      <div className="space-y-4">
                        {headingQuestions.map((q) => {
                          const idx = questions.findIndex((item) => item.id === q.id);
                          const isActive = activeQuestionId === q.id;
                          return (
                            <div
                              key={q.id}
                              onClick={() => setActiveQuestionId(q.id)}
                              className={`relative rounded-2xl bg-white border p-5 sm:p-6 space-y-4 transition-all ${
                                isActive
                                  ? "border-violet-400 shadow-lg ring-1 ring-violet-400/30"
                                  : "border-slate-200 shadow-xs"
                              }`}
                            >
                              {isActive && (
                                <div className="absolute left-0 top-4 bottom-4 w-1.5 rounded-r-full bg-violet-600" />
                              )}

                              <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                                <div className="flex-1 space-y-2">
                                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-100 px-2 text-xs font-bold text-slate-700">
                                    Q{idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={q.text}
                                    onChange={(e) => updateQuestion(q.id, { text: e.target.value })}
                                    placeholder={`Enter Question ${idx + 1}...`}
                                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-violet-500 focus:bg-white"
                                  />
                                </div>

                                <div className="sm:w-56 shrink-0">
                                  <select
                                    value={q.type}
                                    onChange={(e) => updateQuestion(q.id, { type: e.target.value })}
                                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-800 outline-none focus:border-violet-500"
                                  >
                                    {QUESTION_TYPES.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              {/* Per-Question Course Type Override (Segregated by Regulation) */}
                              <div
                                className="space-y-1.5 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-semibold text-slate-400">
                                    Course Type:
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateQuestion(q.id, { courseTypes: [] })}
                                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold border transition-all ${
                                      (q.courseTypes || []).length === 0
                                        ? "bg-slate-800 text-white border-slate-800"
                                        : "bg-slate-50 text-slate-500 border-slate-200"
                                    }`}
                                  >
                                    {(heading.courseTypes || []).length > 0
                                      ? `Inherit (${heading.courseTypes.map((t) => t.split(":::").pop()).join(", ")})`
                                      : "All"}
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {courseTypesByReg.map((regGrp) => (
                                    <div
                                      key={regGrp.regKey}
                                      className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-50 border border-slate-200/80 px-2 py-1"
                                    >
                                      <span className="text-[9px] font-extrabold uppercase text-indigo-600 mr-1">
                                        {regGrp.regLabel}:
                                      </span>
                                      {regGrp.types.map((cType) => {
                                        const token = `${regGrp.regLabel}:::${cType}`;
                                        const sel = (q.courseTypes || []).includes(token);
                                        return (
                                          <button
                                            key={token}
                                            type="button"
                                            onClick={() => toggleQuestionCourseType(q.id, token)}
                                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold border transition-all ${
                                              sel
                                                ? "bg-indigo-600 text-white border-indigo-600"
                                                : "bg-white text-slate-500 border-slate-200 hover:border-indigo-300"
                                            }`}
                                          >
                                            {cType}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  ))}
                                </div>
                              </div>

                              {/* Preview / Options */}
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
                                {(q.type === "single_ans" || q.type === "multiple_ans") && (
                                  <div className="space-y-2 pt-1">
                                    {(q.options || []).map((opt, optIdx) => (
                                      <div key={optIdx} className="flex items-center gap-2.5">
                                        {q.type === "single_ans" ? (
                                          <CircleDot className="h-4 w-4 text-violet-400 shrink-0" />
                                        ) : (
                                          <CheckSquare className="h-4 w-4 text-violet-400 shrink-0" />
                                        )}
                                        <input
                                          type="text"
                                          value={opt}
                                          onChange={(e) => updateOption(q.id, optIdx, e.target.value)}
                                          placeholder={`Option ${optIdx + 1}`}
                                          className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-violet-500"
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
                                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:text-violet-800 pt-1"
                                    >
                                      <Plus className="h-3.5 w-3.5" /> Add Option
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Footer Controls */}
                              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      moveQuestion(idx, -1);
                                    }}
                                    disabled={idx === 0}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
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
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      duplicateQuestion(idx);
                                    }}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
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
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>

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
                                      backgroundColor: q.required ? "#7c3aed" : "#cbd5e1",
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

                      <button
                        type="button"
                        onClick={() => addQuestion(heading.id)}
                        className="w-full rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 py-2.5 text-xs font-bold text-slate-700 hover:border-violet-400 hover:bg-violet-50/50 hover:text-violet-700 transition-all flex items-center justify-center gap-1.5"
                      >
                        <Plus className="h-4 w-4" />
                        Add Question to &quot;{heading.title || `Heading ${hIdx + 1}`}&quot;
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={addHeading}
                className="w-full rounded-2xl border-2 border-dashed border-violet-300 bg-violet-50/50 py-4 text-sm font-bold text-violet-700 hover:bg-violet-50 transition-all flex items-center justify-center gap-2"
              >
                <Plus className="h-5 w-5" />
                Add New Heading / Section
              </button>
            </div>
          )}

          {/* ==================== RESPONSES VIEW (HOD & PRINCIPAL) ==================== */}
          {mode === "responses" && selectedSurvey && canViewResponses && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setMode("list")}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Feedback Surveys
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 border border-violet-200 px-3 py-1 text-xs font-bold text-violet-800">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Student Identities Hidden
                  </span>
                  {scopedResponses.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportFeedbackCsv}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export CSV
                    </button>
                  )}
                </div>
              </div>

              {loadingResponses ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
                </div>
              ) : responses.length === 0 ? (
                <div className="rounded-2xl bg-white border border-slate-200 p-12 text-center">
                  <Users className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-600">
                    No student feedback submissions yet.
                  </p>
                </div>
              ) : (
                <>
                  {/* Multi-level Segregation Filter Bar (Department / Batch / Semester / Course Type) */}
                  <div className="rounded-2xl bg-white border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {!defaultDepartment && responseFilterOptions.departments.length > 0 && (
                      <div>
                        <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                          Department
                        </label>
                        <select
                          value={respDeptFilter}
                          onChange={(e) => {
                            setRespDeptFilter(e.target.value);
                            setSubjectFilter("ALL");
                            setFacultyFilter("ALL");
                          }}
                          className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
                        >
                          <option value="ALL">All Departments</option>
                          {responseFilterOptions.departments.map((d) => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        Batch
                      </label>
                      <select
                        value={respBatchFilter}
                        onChange={(e) => {
                          setRespBatchFilter(e.target.value);
                          setSubjectFilter("ALL");
                          setFacultyFilter("ALL");
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
                      >
                        <option value="ALL">All Batches</option>
                        {responseFilterOptions.batches.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        Semester
                      </label>
                      <select
                        value={respSemFilter}
                        onChange={(e) => {
                          setRespSemFilter(e.target.value);
                          setSubjectFilter("ALL");
                          setFacultyFilter("ALL");
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
                      >
                        <option value="ALL">All Semesters</option>
                        {responseFilterOptions.semesters.map((s) => (
                          <option key={s} value={s}>Semester {s}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        Course Type
                      </label>
                      <select
                        value={respCourseTypeFilter}
                        onChange={(e) => {
                          setRespCourseTypeFilter(e.target.value);
                          setSubjectFilter("ALL");
                          setFacultyFilter("ALL");
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
                      >
                        <option value="ALL">All Course Types</option>
                        {responseFilterOptions.courseTypes.map((ct) => (
                          <option key={ct} value={ct}>{ct}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Segregation View Mode: Subject-wise vs Faculty-wise */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              setBreakdownMode("subject");
                              setFacultyFilter("ALL");
                            }}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                              breakdownMode === "subject"
                                ? "bg-indigo-600 text-white"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            By Subject ({subjectBreakdown.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBreakdownMode("faculty");
                              setSubjectFilter("ALL");
                            }}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                              breakdownMode === "faculty"
                                ? "bg-indigo-600 text-white"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            By Faculty ({facultyBreakdown.length})
                          </button>
                        </div>
                        <span className="text-xs font-semibold text-slate-500">
                          {scopedResponses.length} Submissions
                        </span>
                      </div>
                      {(subjectFilter !== "ALL" || facultyFilter !== "ALL") && (
                        <button
                          type="button"
                          onClick={() => {
                            setSubjectFilter("ALL");
                            setFacultyFilter("ALL");
                          }}
                          className="text-xs font-bold text-violet-700 hover:underline"
                        >
                          Clear Selection (Show All)
                        </button>
                      )}
                    </div>

                    {breakdownMode === "subject" ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {subjectBreakdown.map((sub) => {
                          const active = subjectFilter === sub.subjectCode;
                          return (
                            <button
                              key={sub.subjectCode}
                              type="button"
                              onClick={() =>
                                setSubjectFilter((prev) =>
                                  prev === sub.subjectCode ? "ALL" : sub.subjectCode
                                )
                              }
                              className={`text-left rounded-2xl border p-4 transition-all ${
                                active
                                  ? "border-violet-600 bg-violet-50 ring-2 ring-violet-500/20"
                                  : "border-slate-200 bg-white hover:border-violet-300"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-extrabold text-indigo-700">
                                  {sub.subjectCode}
                                </span>
                                {sub.avgRating && (
                                  <span className="inline-flex items-center gap-1 text-xs font-black text-amber-600">
                                    <Star className="h-3.5 w-3.5 fill-amber-400" />
                                    {sub.avgRating}
                                  </span>
                                )}
                              </div>
                              <p className="mt-2 text-xs font-bold text-slate-900 line-clamp-1">
                                {sub.subjectName}
                              </p>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {sub.courseType && (
                                  <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                    {sub.courseType}
                                  </span>
                                )}
                                {sub.semDisplay && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                    Sem {sub.semDisplay}
                                  </span>
                                )}
                              </div>
                              {sub.facultyDisplay && (
                                <p className="text-[11px] text-slate-500 line-clamp-1 mt-1">
                                  Faculty: {sub.facultyDisplay}
                                </p>
                              )}
                              <p className="mt-2 text-[11px] font-bold text-violet-700">
                                {sub.count} Anonymous Submission(s)
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {facultyBreakdown.map((fac) => {
                          const active = facultyFilter === fac.facultyName;
                          return (
                            <button
                              key={fac.facultyName}
                              type="button"
                              onClick={() =>
                                setFacultyFilter((prev) =>
                                  prev === fac.facultyName ? "ALL" : fac.facultyName
                                )
                              }
                              className={`text-left rounded-2xl border p-4 transition-all ${
                                active
                                  ? "border-violet-600 bg-violet-50 ring-2 ring-violet-500/20"
                                  : "border-slate-200 bg-white hover:border-violet-300"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-slate-900 line-clamp-1">
                                  {fac.facultyName}
                                </span>
                                {fac.avgRating && (
                                  <span className="inline-flex items-center gap-1 text-xs font-black text-amber-600 shrink-0">
                                    <Star className="h-3.5 w-3.5 fill-amber-400" />
                                    {fac.avgRating}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1.5 text-[11px] text-slate-500 line-clamp-1">
                                Subjects: {fac.subjectsDisplay || "—"}
                              </p>
                              <p className="mt-2 text-[11px] font-bold text-violet-700">
                                {fac.count} Anonymous Submission(s)
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Summary vs Individual Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setResponseTab("summary")}
                        className={`px-4 py-1.5 rounded-lg text-xs font-bold ${
                          responseTab === "summary"
                            ? "bg-violet-600 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Aggregated Summary
                      </button>
                      <button
                        type="button"
                        onClick={() => setResponseTab("individual")}
                        className={`px-4 py-1.5 rounded-lg text-xs font-bold ${
                          responseTab === "individual"
                            ? "bg-violet-600 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Anonymous Responses ({filteredResponses.length})
                      </button>
                    </div>
                    <span className="text-xs font-bold text-slate-500">
                      Active Scope:{" "}
                      {breakdownMode === "subject"
                        ? subjectFilter === "ALL"
                          ? "All Subjects"
                          : subjectFilter
                        : facultyFilter === "ALL"
                        ? "All Faculty"
                        : facultyFilter}
                    </span>
                  </div>

                  {responseTab === "summary" ? (
                    <div className="space-y-4">
                      {(selectedSurvey.questions || []).map((q, qIdx) => {
                        const qAnswers = filteredResponses
                          .map((r) => r.answers?.[q.id])
                          .filter((v) => v !== undefined && v !== null && v !== "");
                        return (
                          <div
                            key={q.id}
                            className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <span className="text-[11px] font-bold text-violet-600 uppercase">
                                  Q{qIdx + 1} •{" "}
                                  {QUESTION_TYPES.find((t) => t.id === q.type)?.label || q.type}
                                </span>
                                <h4 className="text-sm font-bold text-slate-900 mt-0.5">{q.text}</h4>
                              </div>
                              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                                {qAnswers.length} answered
                              </span>
                            </div>

                            {q.type === "rating" && (
                              <div className="space-y-2">
                                {(() => {
                                  const nums = qAnswers.map(Number).filter((n) => !isNaN(n));
                                  const avg = nums.length
                                    ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2)
                                    : "0.00";
                                  return (
                                    <>
                                      <div className="text-2xl font-black text-amber-500">
                                        {avg}{" "}
                                        <span className="text-xs font-semibold text-slate-500">
                                          / 5.00
                                        </span>
                                      </div>
                                      {[5, 4, 3, 2, 1].map((star) => {
                                        const count = nums.filter((n) => n === star).length;
                                        const pct = nums.length
                                          ? Math.round((count / nums.length) * 100)
                                          : 0;
                                        return (
                                          <div key={star} className="flex items-center gap-3 text-xs">
                                            <span className="w-8 font-bold">{star} ★</span>
                                            <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                                              <div
                                                className="h-full rounded-full bg-amber-400"
                                                style={{ width: `${pct}%` }}
                                              />
                                            </div>
                                            <span className="w-16 text-right font-semibold text-slate-600">
                                              {count} ({pct}%)
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </>
                                  );
                                })()}
                              </div>
                            )}

                            {(q.type === "single_ans" || q.type === "multiple_ans") && (
                              <div className="space-y-2">
                                {(q.options || []).map((opt, oIdx) => {
                                  const count = qAnswers.filter((ans) =>
                                    Array.isArray(ans) ? ans.includes(opt) : ans === opt
                                  ).length;
                                  const pct = qAnswers.length
                                    ? Math.round((count / qAnswers.length) * 100)
                                    : 0;
                                  return (
                                    <div key={oIdx} className="space-y-1">
                                      <div className="flex justify-between text-xs font-semibold text-slate-700">
                                        <span>{opt}</span>
                                        <span>
                                          {count} ({pct}%)
                                        </span>
                                      </div>
                                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                        <div
                                          className="h-full rounded-full bg-violet-600"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {(q.type === "short_para" || q.type === "long_para") && (
                              <div className="max-h-56 overflow-y-auto space-y-2">
                                {qAnswers.length === 0 ? (
                                  <p className="text-xs text-slate-400 italic">No text responses.</p>
                                ) : (
                                  qAnswers.map((txt, tIdx) => (
                                    <div
                                      key={tIdx}
                                      className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-700"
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
                    <div className="space-y-3">
                      {filteredResponses.map((r, rIdx) => (
                        <div
                          key={r.id}
                          className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Anonymous #{rIdx + 1}
                              </span>
                              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                                {r.subjectCode} — {r.subjectName}
                              </span>
                              {r.facultyName && (
                                <span className="text-xs font-medium text-slate-500">
                                  ({r.facultyName})
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400">
                              {r.submittedAt?.toDate?.()?.toLocaleString?.() || ""}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                                  <div className="mt-1 text-xs font-semibold text-slate-800">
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
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Preview Modal */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl bg-slate-50 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">
                <Eye className="h-3.5 w-3.5" /> Student View Preview (Per Subject)
              </span>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="rounded-xl p-2 text-slate-500 hover:bg-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-1">
              <h3 className="text-lg font-extrabold text-slate-900">{surveyTitle}</h3>
              <p className="text-xs text-slate-500">{surveyDescription}</p>
            </div>
            {questions.map((q, idx) => (
              <div key={q.id} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-2.5">
                <div className="text-sm font-bold text-slate-900">
                  {idx + 1}. {q.text || "(Untitled)"}{" "}
                  {q.required && <span className="text-rose-500">*</span>}
                </div>
                {q.type === "short_para" && (
                  <input
                    disabled
                    placeholder="Short answer..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  />
                )}
                {q.type === "long_para" && (
                  <textarea
                    disabled
                    rows={3}
                    placeholder="Long answer..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  />
                )}
                {q.type === "rating" && (
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star key={n} className="h-5 w-5 text-slate-300" />
                    ))}
                  </div>
                )}
                {(q.type === "single_ans" || q.type === "multiple_ans") && (
                  <div className="space-y-1.5">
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
  );
}
