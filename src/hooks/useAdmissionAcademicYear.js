import { useEffect, useState, useCallback } from "react";
import {
  DEFAULT_ADMISSION_ACADEMIC_YEAR,
  getAdmissionAcademicYearsRealtime,
  getInitialAcademicYearsState,
  getStoredSelectedAcademicYear,
  setStoredSelectedAcademicYear,
} from "../services/admissionYearService";

export function useAdmissionAcademicYear() {
  const [academicYears, setAcademicYears] = useState(() => getInitialAcademicYearsState().years);
  const [yearRanges, setYearRanges] = useState(() => getInitialAcademicYearsState().yearRanges);
  const [selectedAcademicYear, setSelectedAcademicYearState] = useState(() =>
    getStoredSelectedAcademicYear()
  );

  useEffect(() => {
    const unsub = getAdmissionAcademicYearsRealtime(({ years, yearRanges: ranges }) => {
      setAcademicYears(years);
      setYearRanges(ranges || {});
      setSelectedAcademicYearState((prev) => {
        if (years.includes(prev)) return prev;
        const fallback = years[0] || DEFAULT_ADMISSION_ACADEMIC_YEAR;
        setStoredSelectedAcademicYear(fallback);
        return fallback;
      });
    });
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, []);

  const setSelectedAcademicYear = useCallback((year) => {
    const next = year || DEFAULT_ADMISSION_ACADEMIC_YEAR;
    setSelectedAcademicYearState(next);
    setStoredSelectedAcademicYear(next);
  }, []);

  return {
    academicYears,
    yearRanges,
    selectedAcademicYear,
    setSelectedAcademicYear,
  };
}
