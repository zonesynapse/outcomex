import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import { db } from "../firebase";
import { DEFAULT_ADMISSION_ACADEMIC_YEAR } from "./admissionYearService";

const SEAT_CONFIG_ROOT = "seatConfigurations";
const STUDENTS_ROOT = "students"; // For calculating filled seats

export const sanitizeKey = (key) => {
  if (!key) return key;
  return String(key).replace(/\./g, '%2E').replace(/#/g, '%23').replace(/\$/g, '%24').replace(/\[/g, '%5B').replace(/\]/g, '%5D');
};

export const desanitizeKey = (key) => {
  if (!key) return key;
  return String(key).replace(/%2E/g, '.').replace(/%23/g, '#').replace(/%24/g, '$').replace(/%5B/g, '[').replace(/%5D/g, ']');
};

function getSeatDocId(department, academicYear = DEFAULT_ADMISSION_ACADEMIC_YEAR) {
  const ay = String(academicYear || "").trim() || DEFAULT_ADMISSION_ACADEMIC_YEAR;
  if (ay === DEFAULT_ADMISSION_ACADEMIC_YEAR) {
    return sanitizeKey(department);
  }
  return `${sanitizeKey(ay)}__${sanitizeKey(department)}`;
}

export function getSeatConfigurationsRealtime(onData, onError, academicYear = DEFAULT_ADMISSION_ACADEMIC_YEAR) {
  const seatConfigRef = collection(db, SEAT_CONFIG_ROOT);
  const targetAy = String(academicYear || "").trim() || DEFAULT_ADMISSION_ACADEMIC_YEAR;

  return onSnapshot(
    seatConfigRef,
    (snapshot) => {
      const desanitizedData = {};
      snapshot.forEach(docSnap => {
        const raw = docSnap.data() || {};
        const id = docSnap.id;
        const hasAyPrefix = /^\d{4}-\d{4}__/.test(id);
        const docAy = String(raw.academicYear || "").trim() || (hasAyPrefix ? id.split("__")[0] : DEFAULT_ADMISSION_ACADEMIC_YEAR);
        if (docAy !== targetAy) return;

        const deptName = raw.department
          ? raw.department
          : hasAyPrefix
          ? desanitizeKey(id.split("__").slice(1).join("__"))
          : desanitizeKey(id);

        desanitizedData[deptName] = raw;
      });
      onData(desanitizedData);
    },
    (error) => {
      if (onError) onError(error);
      else console.error("Seat configurations fetch error:", error);
    }
  );
}

export function getStudentsRealtime(onData, onError) {
  const studentsRef = collection(db, STUDENTS_ROOT);

  return onSnapshot(
    studentsRef,
    (snapshot) => {
      const data = {};
      snapshot.forEach(docSnap => {
          data[docSnap.id] = docSnap.data();
      });
      onData(data);
    },
    (error) => {
      if (onError) onError(error);
      else console.error("Students fetch error:", error);
    }
  );
}

export async function saveSeatConfiguration(department, config, academicYear = DEFAULT_ADMISSION_ACADEMIC_YEAR) {
  const targetAy = String(academicYear || "").trim() || DEFAULT_ADMISSION_ACADEMIC_YEAR;
  const dataToSave = {
    totalIntake: Number(config.totalIntake) || 0,
    quotas: config.quotas || {},
    academicYear: targetAy,
    department
  };
  
  // Clean up any empty quotas or convert to number
  Object.keys(dataToSave.quotas).forEach(q => {
    if (typeof dataToSave.quotas[q] === 'object' && dataToSave.quotas[q] !== null) {
      Object.keys(dataToSave.quotas[q]).forEach(comm => {
        dataToSave.quotas[q][comm] = Number(dataToSave.quotas[q][comm]) || 0;
      });
    } else {
      dataToSave.quotas[q] = Number(dataToSave.quotas[q]) || 0;
    }
  });

  await setDoc(doc(db, SEAT_CONFIG_ROOT, getSeatDocId(department, targetAy)), dataToSave);
}

export async function updateSeatConfiguration(department, updates, academicYear = DEFAULT_ADMISSION_ACADEMIC_YEAR) {
  await updateDoc(doc(db, SEAT_CONFIG_ROOT, getSeatDocId(department, academicYear)), updates);
}

export async function deleteSeatConfiguration(department, academicYear = DEFAULT_ADMISSION_ACADEMIC_YEAR) {
  await deleteDoc(doc(db, SEAT_CONFIG_ROOT, getSeatDocId(department, academicYear)));
}
