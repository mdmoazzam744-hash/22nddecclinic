/**
 * Local data & auth store backed exclusively by browser localStorage.
 *
 * Stores:
 * - "appointments": Appointment[]
 * - "users": User[]
 * - "patient_session": PatientSession
 *
 * All persistence lives in this single module so it can be swapped for a real
 * backend/database later without changing the UI code.
 */

export const APPOINTMENTS_STORE_KEY = "appointments";
export const USERS_STORE_KEY = "users";
export const SESSION_STORE_KEY = "patient_session";
const DEMO_SEEDED_KEY = "lakeside_demo_seeded";

export const DEMO_ACCOUNT = {
  name: "Amina Al Mansoori",
  email: "demo@lakesidemedical.ae",
  password: "demo1234",
  phone: "+971 50 555 0142",
};

export type AppointmentStatus =
  | "Pending"
  | "Booked"
  | "booked"
  | "confirmed"
  | "completed"
  | "cancelled";

export interface Appointment {
  id: string;
  specialty: string;
  doctor: string;
  appointment_datetime: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string;
  status: AppointmentStatus;
  stripeSessionId?: string;
  created_at: string;
}

export interface NewAppointmentInput {
  specialty: string;
  doctor: string;
  appointment_datetime: string;
  patient_name: string;
  patient_phone: string;
  patient_email: string;
  status?: AppointmentStatus;
}

export interface User {
  id: string;
  name: string;
  email: string;
  password: string;
  created_at: string;
}

export interface PatientSession {
  user_id: string;
  name: string;
  email: string;
  logged_in_at: string;
}

export interface AuthResult {
  ok: boolean;
  session?: PatientSession;
  error?: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function generateId(prefix: string): string {
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${timePart}-${randomPart}`;
}

function readList<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, records: T[]): void {
  window.localStorage.setItem(key, JSON.stringify(records));
}

// ============================================================================
// Appointments Store ("appointments")
// ============================================================================

/** Return all stored appointments, newest first. */
export function getAppointments(): Appointment[] {
  return readList<Appointment>(APPOINTMENTS_STORE_KEY).sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
}

/** Return only appointments matching the given patient email, newest first. */
export function getAppointmentsByEmail(email: string): Appointment[] {
  const target = normalizeEmail(email);
  if (!target) return [];
  return getAppointments().filter((item) => normalizeEmail(item.patient_email) === target);
}

/** Find a single appointment by its ID. */
export function getAppointmentById(id: string): Appointment | undefined {
  return readList<Appointment>(APPOINTMENTS_STORE_KEY).find((item) => item.id === id);
}

/** Create and persist a new appointment in the local "appointments" store. */
export function createAppointment(input: NewAppointmentInput): Appointment {
  const appointment: Appointment = {
    id: generateId("LMC"),
    specialty: input.specialty.trim(),
    doctor: input.doctor.trim(),
    appointment_datetime: input.appointment_datetime,
    patient_name: input.patient_name.trim(),
    patient_phone: input.patient_phone.trim(),
    patient_email: normalizeEmail(input.patient_email),
    status: input.status ?? "booked",
    created_at: new Date().toISOString(),
  };

  const existing = readList<Appointment>(APPOINTMENTS_STORE_KEY);
  existing.push(appointment);
  writeList(APPOINTMENTS_STORE_KEY, existing);

  return appointment;
}

/** Insert or update an appointment record by ID (used to sync server bookings). */
export function upsertAppointment(record: Appointment): Appointment {
  const normalized: Appointment = {
    ...record,
    patient_email: normalizeEmail(record.patient_email),
  };
  const records = readList<Appointment>(APPOINTMENTS_STORE_KEY);
  const index = records.findIndex((item) => item.id === normalized.id);
  if (index >= 0) {
    records[index] = { ...records[index], ...normalized };
  } else {
    records.push(normalized);
  }
  writeList(APPOINTMENTS_STORE_KEY, records);
  return normalized;
}

/** Update an existing appointment's status. */
export function updateAppointmentStatus(
  id: string,
  status: AppointmentStatus
): Appointment | null {
  const records = readList<Appointment>(APPOINTMENTS_STORE_KEY);
  const target = records.find((item) => item.id === id);
  if (!target) return null;

  target.status = status;
  writeList(APPOINTMENTS_STORE_KEY, records);
  return target;
}

/** Delete an appointment by ID. */
export function deleteAppointment(id: string): boolean {
  const records = readList<Appointment>(APPOINTMENTS_STORE_KEY);
  const next = records.filter((item) => item.id !== id);
  if (next.length === records.length) return false;

  writeList(APPOINTMENTS_STORE_KEY, next);
  return true;
}

/** Remove all locally stored appointments. */
export function clearAppointments(): void {
  window.localStorage.removeItem(APPOINTMENTS_STORE_KEY);
}

// ============================================================================
// Local Users ("users") & Session ("patient_session")
// ============================================================================

/** Ensure a ready-to-use demo patient account (and sample booking) exists on this device. */
export function ensureDemoAccount(): void {
  const users = readList<User>(USERS_STORE_KEY);
  const demoExists = users.some(
    (u) => normalizeEmail(u.email) === normalizeEmail(DEMO_ACCOUNT.email)
  );

  if (!demoExists) {
    users.push({
      id: "USR-DEMO-0001",
      name: DEMO_ACCOUNT.name,
      email: DEMO_ACCOUNT.email,
      password: DEMO_ACCOUNT.password,
      created_at: new Date().toISOString(),
    });
    writeList(USERS_STORE_KEY, users);
  }

  if (!window.localStorage.getItem(DEMO_SEEDED_KEY)) {
    const appointments = readList<Appointment>(APPOINTMENTS_STORE_KEY);
    const hasDemoAppointment = appointments.some(
      (a) => normalizeEmail(a.patient_email) === normalizeEmail(DEMO_ACCOUNT.email)
    );

    if (!hasDemoAppointment) {
      const nextDay = new Date();
      nextDay.setDate(nextDay.getDate() + 1);
      if (nextDay.getDay() === 0) nextDay.setDate(nextDay.getDate() + 1);
      const yyyy = nextDay.getFullYear();
      const mm = String(nextDay.getMonth() + 1).padStart(2, "0");
      const dd = String(nextDay.getDate()).padStart(2, "0");

      appointments.push({
        id: "LMC-DEMO-1001",
        specialty: "General Physician",
        doctor: "Dr. Sara Ahmed",
        appointment_datetime: `${yyyy}-${mm}-${dd}T10:30:00+04:00`,
        patient_name: DEMO_ACCOUNT.name,
        patient_phone: DEMO_ACCOUNT.phone,
        patient_email: DEMO_ACCOUNT.email,
        status: "booked",
        created_at: new Date().toISOString(),
      });
      writeList(APPOINTMENTS_STORE_KEY, appointments);
    }

    window.localStorage.setItem(DEMO_SEEDED_KEY, "1");
  }
}

/** Return all registered local users. */
export function getUsers(): User[] {
  ensureDemoAccount();
  return readList<User>(USERS_STORE_KEY);
}

function saveSession(user: User): PatientSession {
  const session: PatientSession = {
    user_id: user.id,
    name: user.name,
    email: user.email,
    logged_in_at: new Date().toISOString(),
  };
  window.localStorage.setItem(SESSION_STORE_KEY, JSON.stringify(session));
  return session;
}

/** Return the currently logged-in patient session, or null if signed out. */
export function getCurrentSession(): PatientSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PatientSession>;
    if (!parsed || typeof parsed.email !== "string" || !parsed.email.trim()) {
      return null;
    }
    return {
      user_id: parsed.user_id ?? "",
      name: parsed.name ?? "",
      email: normalizeEmail(parsed.email),
      logged_in_at: parsed.logged_in_at ?? "",
    };
  } catch {
    return null;
  }
}

/** Register a new patient account in localStorage "users" and start a session. */
export function signUpUser(email: string, password: string, name = ""): AuthResult {
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = password.trim();
  const cleanName = name.trim();

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: "Please enter a valid email address." };
  }
  if (cleanPassword.length < 6) {
    return { ok: false, error: "Password must be at least 6 characters long." };
  }

  const users = readList<User>(USERS_STORE_KEY);
  const duplicate = users.find((u) => normalizeEmail(u.email) === cleanEmail);
  if (duplicate) {
    return {
      ok: false,
      error: "An account with this email already exists on this device. Please log in instead.",
    };
  }

  const newUser: User = {
    id: generateId("USR"),
    name: cleanName,
    email: cleanEmail,
    password: cleanPassword,
    created_at: new Date().toISOString(),
  };

  users.push(newUser);
  writeList(USERS_STORE_KEY, users);

  const session = saveSession(newUser);
  return { ok: true, session };
}

/** Log in an existing patient from localStorage "users" and start a session. */
export function loginUser(email: string, password: string): AuthResult {
  ensureDemoAccount();
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = password.trim();

  if (!cleanEmail || !cleanPassword) {
    return { ok: false, error: "Please enter both your email and password." };
  }

  const users = readList<User>(USERS_STORE_KEY);
  const matched = users.find(
    (u) => normalizeEmail(u.email) === cleanEmail && u.password === cleanPassword
  );

  if (!matched) {
    return {
      ok: false,
      error: "Invalid email or password. If you are new, switch to Sign Up.",
    };
  }

  const session = saveSession(matched);
  return { ok: true, session };
}

/** Clear the active patient session. */
export function logoutUser(): void {
  window.localStorage.removeItem(SESSION_STORE_KEY);
}
