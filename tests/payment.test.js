const fs = require("fs");
const os = require("os");
const path = require("path");
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");

// Configure an isolated temporary SQLite database via DB_PATH (never data/lakeside.db)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lakeside-payment-test-"));
const tempDbPath = path.join(tmpDir, "test-appointments.db");
process.env.DB_PATH = tempDbPath;

const db = require("../data/db");
const {
  verifyAndFinalizePayment,
  processSandboxCardDeposit,
} = require("../services/paymentService");
const { createApp } = require("../server");

const PRODUCTION_DB_PATH = path.resolve(__dirname, "..", "data", "lakeside.db");

function createFakeStripe(sessionMap) {
  return {
    checkout: {
      sessions: {
        async retrieve(sessionId) {
          if (sessionMap.has(sessionId)) {
            return sessionMap.get(sessionId);
          }
          throw new Error(`No such checkout.session: ${sessionId}`);
        },
      },
    },
  };
}

describe("Stripe deposit payment verification flow", () => {
  before(() => {
    assert.notEqual(
      path.resolve(db.DB_PATH),
      PRODUCTION_DB_PATH,
      "Tests must use temporary DB_PATH, never data/lakeside.db"
    );
  });

  after(() => {
    db.closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("1. A paid session becomes 'Booked'", async () => {
    const pending = db.createPendingAppointment({
      specialty: "Cardiologist",
      doctor: "Dr. Raj Mehta",
      appointment_datetime: "2026-12-26T10:30:00+04:00",
      patient_name: "Nadia Karim",
      patient_phone: "+971 50 111 2222",
      patient_email: "nadia@example.com",
      stripeSessionId: "cs_test_paid_001",
    });

    assert.equal(pending.status, "Pending");

    const fakeStripe = createFakeStripe(
      new Map([["cs_test_paid_001", { id: "cs_test_paid_001", payment_status: "paid" }]])
    );

    const result = await verifyAndFinalizePayment({
      sessionId: "cs_test_paid_001",
      stripeClient: fakeStripe,
      db,
    });

    assert.equal(result.paid, true);
    assert.equal(result.appointment.status, "Booked");

    const stored = db.findAppointmentById(pending.id);
    assert.equal(stored.status, "Booked");
  });

  test("2. An unpaid session stays 'Pending'", async () => {
    const pending = db.createPendingAppointment({
      specialty: "ENT",
      doctor: "Dr. Omar Khan",
      appointment_datetime: "2026-12-26T14:00:00+04:00",
      patient_name: "Tariq Saeed",
      patient_phone: "+971 50 333 4444",
      patient_email: "tariq@example.com",
      stripeSessionId: "cs_test_unpaid_002",
    });

    const fakeStripe = createFakeStripe(
      new Map([["cs_test_unpaid_002", { id: "cs_test_unpaid_002", payment_status: "unpaid" }]])
    );

    const result = await verifyAndFinalizePayment({
      sessionId: "cs_test_unpaid_002",
      stripeClient: fakeStripe,
      db,
    });

    assert.equal(result.paid, false);
    assert.equal(result.appointment.status, "Pending");

    const stored = db.findAppointmentById(pending.id);
    assert.equal(stored.status, "Pending");
  });

  test("3. An unknown session id changes nothing", async () => {
    const beforeSnapshot = db.getAllAppointments();

    const fakeStripe = createFakeStripe(new Map());

    const result = await verifyAndFinalizePayment({
      sessionId: "cs_test_unknown_999",
      stripeClient: fakeStripe,
      db,
    });

    assert.equal(result.found, false);
    assert.equal(result.paid, false);
    assert.equal(result.appointment, null);

    const afterSnapshot = db.getAllAppointments();
    assert.deepEqual(afterSnapshot, beforeSnapshot);
  });

  test("4. Loading /booking-success twice still leaves one 'Booked' appointment", async () => {
    const pending = db.createPendingAppointment({
      specialty: "Dentist",
      doctor: "Dr. Lina Haddad",
      appointment_datetime: "2026-12-27T16:30:00+04:00",
      patient_name: "Hana Mansour",
      patient_phone: "+971 50 555 6666",
      patient_email: "hana@example.com",
      stripeSessionId: "cs_test_idempotent_004",
    });

    const fakeStripe = createFakeStripe(
      new Map([
        [
          "cs_test_idempotent_004",
          { id: "cs_test_idempotent_004", payment_status: "paid" },
        ],
      ])
    );

    const testApp = createApp({ stripeClient: fakeStripe, db });
    const server = await new Promise((resolve) => {
      const s = testApp.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const { port } = server.address();
      const url = `http://127.0.0.1:${port}/booking-success?session_id=cs_test_idempotent_004`;

      const res1 = await fetch(url);
      const html1 = await res1.text();
      assert.equal(res1.status, 200);
      assert.match(html1, /Booking Confirmed/);

      const res2 = await fetch(url);
      const html2 = await res2.text();
      assert.equal(res2.status, 200);
      assert.match(html2, /Booking Confirmed/);

      const matching = db
        .getAllAppointments()
        .filter((a) => a.stripeSessionId === "cs_test_idempotent_004");

      assert.equal(matching.length, 1);
      assert.equal(matching[0].id, pending.id);
      assert.equal(matching[0].status, "Booked");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("5. Inline approved test card becomes 'Booked' without storing card number", async () => {
    const result = await processSandboxCardDeposit({
      booking: {
        specialty: "General Physician",
        doctor: "Dr. Sara Ahmed",
        appointment_datetime: "2026-12-28T10:00:00+04:00",
        patient_name: "Layla Hassan",
        patient_phone: "+971 50 777 8888",
        patient_email: "layla@example.com",
      },
      card: {
        name: "Layla Hassan",
        number: "4242 4242 4242 4242",
        expiry: "12/28",
        cvc: "424",
      },
      db,
    });

    assert.equal(result.ok, true);
    assert.equal(result.paid, true);
    assert.equal(result.cardLast4, "4242");
    assert.equal(result.appointment.status, "Booked");

    const stored = db.findAppointmentById(result.appointment.id);
    assert.equal(stored.status, "Booked");
    assert.equal(JSON.stringify(stored).includes("4242424242424242"), false);
  });

  test("6. Inline declined test card stays 'Pending'", async () => {
    const result = await processSandboxCardDeposit({
      booking: {
        specialty: "ENT",
        doctor: "Dr. Omar Khan",
        appointment_datetime: "2026-12-28T11:30:00+04:00",
        patient_name: "Omar Farooq",
        patient_phone: "+971 50 999 0000",
        patient_email: "omar@example.com",
      },
      card: {
        name: "Omar Farooq",
        number: "4000 0000 0000 0002",
        expiry: "12/28",
        cvc: "424",
      },
      db,
    });

    assert.equal(result.ok, false);
    assert.equal(result.paid, false);
    assert.equal(result.appointment.status, "Pending");

    const stored = db.findAppointmentById(result.appointment.id);
    assert.equal(stored.status, "Pending");
  });
});
