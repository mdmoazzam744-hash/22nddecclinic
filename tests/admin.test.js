const fs = require("fs");
const os = require("os");
const path = require("path");
const bcrypt = require("bcryptjs");
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");

// Isolated temporary database via DB_PATH (never data/lakeside.db)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lakeside-admin-test-"));
process.env.DB_PATH = path.join(tmpDir, "test-admin.db");
process.env.ADMIN_EMAIL = "admin@lakeside.local";
process.env.ADMIN_PASSWORD = "TestAdminPassword!99";
process.env.SESSION_SECRET = "test-session-secret-only";

const db = require("../data/db");
const appointmentService = require("../services/appointmentService");
const { createApp } = require("../server");

function extractCookie(response) {
  const raw = response.headers.get("set-cookie");
  if (!raw) return "";
  return raw.split(";")[0];
}

describe("Admin dashboard, bcrypt seeding, role guard, and appointmentService", () => {
  let server;
  let baseUrl;
  let adminCookie = "";
  let patientCookie = "";

  before(async () => {
    const app = createApp({ db, seedAdmin: true });
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    db.closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("1. users table has role column (default 'patient') and startup seeds hashed admin user", () => {
    const columns = db.db.prepare("PRAGMA table_info(users)").all();
    const roleCol = columns.find((col) => col.name === "role");
    assert.ok(roleCol, "users table must include a role column");
    assert.equal(roleCol.dflt_value, "'patient'");

    const admin = db.findUserByEmail("admin@lakeside.local");
    assert.ok(admin, "Admin user should be seeded on startup");
    assert.equal(admin.role, "admin");
    assert.notEqual(admin.password_hash, process.env.ADMIN_PASSWORD);
    assert.equal(
      bcrypt.compareSync(process.env.ADMIN_PASSWORD, admin.password_hash),
      true
    );

    // Running seedAdminUser a second time does not duplicate or overwrite
    const secondRun = db.seedAdminUser();
    assert.equal(secondRun.seeded, false);
  });

  test("2. Unauthenticated requests to /admin and /admin/api/* are blocked", async () => {
    const pageRes = await fetch(`${baseUrl}/admin`, { redirect: "manual" });
    assert.equal(pageRes.status, 302);
    assert.equal(pageRes.headers.get("location"), "/admin/login");

    const todayRes = await fetch(`${baseUrl}/admin/api/today`);
    assert.equal(todayRes.status, 401);

    const statusRes = await fetch(`${baseUrl}/admin/api/appointments/fake/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Arrived" }),
    });
    assert.equal(statusRes.status, 401);

    // Direct static fetch to /admin.html must also be blocked (404)
    const directFileRes = await fetch(`${baseUrl}/admin.html`);
    assert.equal(directFileRes.status, 404);
  });

  test("3. Signed-in patient role is blocked with 403 on every /admin route", async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Regular Patient",
        email: "patient1@example.com",
        password: "patientpassword",
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupJson = await signupRes.json();
    assert.equal(signupJson.user.role, "patient");
    patientCookie = extractCookie(signupRes);

    const adminPageRes = await fetch(`${baseUrl}/admin`, {
      headers: { Cookie: patientCookie },
    });
    assert.equal(adminPageRes.status, 403);

    const adminApiRes = await fetch(`${baseUrl}/admin/api/appointments`, {
      headers: { Cookie: patientCookie },
    });
    assert.equal(adminApiRes.status, 403);

    const statusRes = await fetch(`${baseUrl}/admin/api/appointments/any/status`, {
      method: "POST",
      headers: {
        Cookie: patientCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "Done" }),
    });
    assert.equal(statusRes.status, 403);
  });

  test("4. Admin login unlocks /admin, today grouping (Asia/Dubai), status updates, and filters", async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@lakeside.local",
        password: process.env.ADMIN_PASSWORD,
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = await loginRes.json();
    assert.equal(loginJson.user.role, "admin");
    adminCookie = extractCookie(loginRes);

    // Confirm /api/auth/me exposes admin role for navbar link visibility
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: adminCookie },
    });
    const meJson = await meRes.json();
    assert.equal(meJson.authenticated, true);
    assert.equal(meJson.user.role, "admin");

    // Confirm /admin HTML loads cleanly with required header text
    const adminPageRes = await fetch(`${baseUrl}/admin`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminPageRes.status, 200);
    const adminHtml = await adminPageRes.text();
    assert.match(adminHtml, /Lakeside Medical Admin/);
    assert.match(adminHtml, /lisrc\.ae/);

    // Seed two appointments for today in Asia/Dubai and one for tomorrow
    const todayDubai = appointmentService.getDubaiDateKey(new Date());
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tomorrowDubai = appointmentService.getDubaiDateKey(tomorrow);

    const a1 = db.createPendingAppointment({
      specialty: "General Physician",
      doctor: "Dr. Sara Ahmed",
      appointment_datetime: `${todayDubai}T09:30:00+04:00`,
      patient_name: "Zainab Noor",
      patient_phone: "+971501112233",
      patient_email: "zainab@example.com",
    });
    const a2 = db.createPendingAppointment({
      specialty: "Cardiologist",
      doctor: "Dr. Raj Mehta",
      appointment_datetime: `${todayDubai}T15:00:00+04:00`,
      patient_name: "Kareem Abbas",
      patient_phone: "+971504445566",
      patient_email: "kareem@example.com",
    });
    const a3 = db.createPendingAppointment({
      specialty: "Dentist",
      doctor: "Dr. Lina Haddad",
      appointment_datetime: `${tomorrowDubai}T11:00:00+04:00`,
      patient_name: "Mona Saleh",
      patient_phone: "+971507778899",
      patient_email: "mona@example.com",
    });

    // Check Today's appointments grouped by doctor
    const todayRes = await fetch(`${baseUrl}/admin/api/today`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(todayRes.status, 200);
    const todayJson = await todayRes.json();
    assert.equal(todayJson.todayDate, todayDubai);
    assert.equal(todayJson.todayCount, 2);
    assert.equal(todayJson.groups.length, 2);

    // Update statuses via admin buttons endpoint (Arrived, Done, No-show, Cancelled)
    for (const [id, status] of [
      [a1.id, "Arrived"],
      [a1.id, "Done"],
      [a2.id, "No-show"],
      [a3.id, "Cancelled"],
    ]) {
      const updateRes = await fetch(
        `${baseUrl}/admin/api/appointments/${encodeURIComponent(id)}/status`,
        {
          method: "POST",
          headers: {
            Cookie: adminCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status }),
        }
      );
      assert.equal(updateRes.status, 200);
      const updateJson = await updateRes.json();
      assert.equal(updateJson.appointment.status, status);
    }

    // Verify All Appointments filters: doctor, status, date, and search (name & phone)
    const byDoctorRes = await fetch(
      `${baseUrl}/admin/api/appointments?doctor=${encodeURIComponent("Dr. Raj Mehta")}`,
      { headers: { Cookie: adminCookie } }
    );
    const byDoctor = await byDoctorRes.json();
    assert.equal(byDoctor.appointments.length, 1);
    assert.equal(byDoctor.appointments[0].patient_name, "Kareem Abbas");

    const byStatusRes = await fetch(
      `${baseUrl}/admin/api/appointments?status=Done`,
      { headers: { Cookie: adminCookie } }
    );
    const byStatus = await byStatusRes.json();
    assert.equal(byStatus.appointments.length, 1);
    assert.equal(byStatus.appointments[0].id, a1.id);

    const byPhoneRes = await fetch(
      `${baseUrl}/admin/api/appointments?search=7778899`,
      { headers: { Cookie: adminCookie } }
    );
    const byPhone = await byPhoneRes.json();
    assert.equal(byPhone.appointments.length, 1);
    assert.equal(byPhone.appointments[0].patient_name, "Mona Saleh");

    const byDateRes = await fetch(
      `${baseUrl}/admin/api/appointments?date=${tomorrowDubai}`,
      { headers: { Cookie: adminCookie } }
    );
    const byDate = await byDateRes.json();
    assert.equal(byDate.appointments.length, 1);
    assert.equal(byDate.appointments[0].id, a3.id);
  });
});
