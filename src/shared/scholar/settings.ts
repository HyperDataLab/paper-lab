const EMAIL_KEY = 'pl.scholar.email';
const OPENALEX_KEY = 'pl.scholar.openalexKey';

export interface ScholarSettings {
  email?: string | null;
  openAlexKey?: string | null;
}

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);
}

function readSetting(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function saveSetting(key: string, value: string, validate: (value: string) => boolean) {
  const trimmed = value.trim();
  if (trimmed && !validate(trimmed)) return false;
  try {
    if (trimmed) localStorage.setItem(key, trimmed);
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getScholarEmail() {
  return readSetting(EMAIL_KEY);
}

export function saveScholarEmail(value: string) {
  return saveSetting(EMAIL_KEY, value, isValidEmail);
}

export function getOpenAlexKey() {
  return readSetting(OPENALEX_KEY);
}

export function saveOpenAlexKey(value: string) {
  return saveSetting(OPENALEX_KEY, value, (key) => /^\S{1,128}$/u.test(key));
}

export function getScholarSettings(): ScholarSettings {
  return { email: getScholarEmail(), openAlexKey: getOpenAlexKey() };
}
