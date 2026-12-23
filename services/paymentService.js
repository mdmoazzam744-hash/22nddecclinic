const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const Stripe = require("stripe");
const defaultDb = require("../data/db");

const ENV_FILE_PATH = path.resolve(__dirname, "..", ".env");
const DEPOSIT_AMOUNT_FILS = 10000; // AED 100.00 in smallest unit (fils)
const DEPOSIT_CURRENCY = "aed";

const SANDBOX_TEST_CARDS = {
  "4242424242424242": { outcome: "paid", stripeTestPm: "pm_card_visa", brand: "Visa" },
  "4000000000000002": {
    outcome: "declined",
    stripeTestPm: "pm_card_chargeDeclined",
    brand: "Visa",
  },
};

function readStripeKeyFromEnv() {
  // Reload .env dynamically so pasting STRIPE_SECRET_KEY into .env works without restarting
  if (fs.existsSync(ENV_FILE_PATH)) {
    try {
      const parsed = dotenv.parse(fs.readFileSync(ENV_FILE_PATH, "utf8"));
      if (typeof parsed.STRIPE_SECRET_KEY === "string" && parsed.STRIPE_SECRET_KEY.trim()) {
        process.env.STRIPE_SECRET_KEY = parsed.STRIPE_SECRET_KEY.trim();
      }
      if (typeof parsed.BASE_URL === "string" && parsed.BASE_URL.trim()) {
        process.env.BASE_URL = parsed.BASE_URL.trim();
      }
    } catch {
      // Fall back to existing process.env
    }
  }
  return String(process.env.STRIPE_SECRET_KEY || "").trim();
}

function getSandboxStripeClient(secretKey) {
  const key =
    secretKey !== undefined ? String(secretKey || "").trim() : readStripeKeyFromEnv();

  if (!key) {
    return {
      ok: false,
      error:
        "Stripe sandbox key is missing. Add STRIPE_SECRET_KEY=sk_test_... to your .env file before creating a checkout.",
    };
  }

  if (!key.startsWith("sk_test_")) {
    return {
      ok: false,
      error:
        "Invalid Stripe key: STRIPE_SECRET_KEY must start with sk_test_ (Stripe sandbox test mode only — live keys are blocked).",
    };
  }

  return {
    ok: true,
    stripe: new Stripe(key),
  };
}

function formatAppointmentDatetime(isoString) {
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    const datePart = date.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Dubai",
    });
    const timePart = date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Dubai",
    });
    return `${datePart} at ${timePart}`;
  } catch {
    return isoString;
  }
}

/**
 * Save booking as "Pending", create a Stripe Checkout Session for AED 100
 * refundable deposit (amount 10000, currency "aed"), and store stripeSessionId.
 */
async function createDepositCheckout({
  booking,
  baseUrl,
  stripeClient = null,
  db = defaultDb,
}) {
  const cleanSpecialty = String(booking?.specialty || "").trim();
  const cleanDoctor = String(booking?.doctor || "").trim();
  const cleanDatetime = String(booking?.appointment_datetime || "").trim();
  const cleanName = String(booking?.patient_name || "").trim();
  const cleanPhone = String(booking?.patient_phone || "").trim();
  const cleanEmail = String(booking?.patient_email || "").trim().toLowerCase();

  if (
    !cleanSpecialty ||
    !cleanDoctor ||
    !cleanDatetime ||
    !cleanName ||
    !cleanPhone ||
    !cleanEmail
  ) {
    return {
      ok: false,
      statusCode: 400,
      error: "Please complete specialty, doctor, date/time, name, phone, and email.",
    };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      ok: false,
      statusCode: 400,
      error: "Please enter a valid email address.",
    };
  }

  let stripe = stripeClient;
  if (!stripe) {
    const check = getSandboxStripeClient();
    if (!check.ok) {
      return { ok: false, statusCode: 400, error: check.error };
    }
    stripe = check.stripe;
  }

  // 1. Save appointment FIRST with status "Pending"
  const pendingAppointment = db.createPendingAppointment({
    specialty: cleanSpecialty,
    doctor: cleanDoctor,
    appointment_datetime: cleanDatetime,
    patient_name: cleanName,
    patient_phone: cleanPhone,
    patient_email: cleanEmail,
  });

  // 2. Create Stripe Checkout Session (AED 100.00 = 10000 fils)
  const cleanBaseUrl = String(baseUrl || "http://localhost:8080").replace(/\/+$/, "");
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: cleanEmail,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: DEPOSIT_CURRENCY,
          unit_amount: DEPOSIT_AMOUNT_FILS,
          product_data: {
            name: "Refundable Consultation Deposit — Lakeside Medical Clinic",
            description: `${cleanSpecialty} with ${cleanDoctor} (${formatAppointmentDatetime(
              cleanDatetime
            )})`,
          },
        },
      },
    ],
    metadata: {
      appointment_id: pendingAppointment.id,
      specialty: cleanSpecialty,
      doctor: cleanDoctor,
    },
    success_url: `${cleanBaseUrl}/booking-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${cleanBaseUrl}/booking`,
  });

  // 3. Persist stripeSessionId on the appointment
  const savedAppointment = db.setStripeSessionId(pendingAppointment.id, session.id);

  return {
    ok: true,
    statusCode: 200,
    url: session.url,
    sessionId: session.id,
    appointment: savedAppointment,
  };
}

/**
 * Verify a Checkout Session with Stripe on the server and update the matching
 * appointment to "Booked" ONLY when Stripe reports payment_status === "paid".
 */
async function verifyAndFinalizePayment({
  sessionId,
  stripeClient = null,
  db = defaultDb,
}) {
  const cleanSessionId = String(sessionId || "").trim();

  if (!cleanSessionId) {
    return {
      ok: false,
      statusCode: 400,
      paid: false,
      found: false,
      heading: "Payment Not Completed",
      message:
        "Missing Stripe Checkout Session ID. Your booking cannot be verified without a valid payment session.",
      appointment: null,
    };
  }

  const appointment = db.findAppointmentByStripeSessionId(cleanSessionId);
  if (!appointment) {
    return {
      ok: false,
      statusCode: 404,
      paid: false,
      found: false,
      heading: "Booking Not Found",
      message:
        "We could not find an appointment matching this payment session. Please start a new booking.",
      appointment: null,
    };
  }

  let stripe = stripeClient;
  if (!stripe) {
    const check = getSandboxStripeClient();
    if (!check.ok) {
      return {
        ok: false,
        statusCode: 400,
        paid: false,
        found: true,
        heading: "Payment Verification Unavailable",
        message: check.error,
        appointment,
      };
    }
    stripe = check.stripe;
  }

  // Always retrieve the Checkout Session from Stripe on the server — never trust the redirect alone
  const stripeSession = await stripe.checkout.sessions.retrieve(cleanSessionId);

  if (stripeSession && stripeSession.payment_status === "paid") {
    const finalAppointment =
      appointment.status === "Booked"
        ? appointment
        : db.updateAppointmentStatusById(appointment.id, "Booked");

    return {
      ok: true,
      statusCode: 200,
      paid: true,
      found: true,
      heading: "Booking Confirmed",
      message:
        "Your AED 100 refundable consultation deposit has been verified and your appointment is booked.",
      appointment: finalAppointment,
    };
  }

  // Payment not completed — appointment stays "Pending"
  return {
    ok: true,
    statusCode: 200,
    paid: false,
    found: true,
    heading: "Payment Not Completed",
    message:
      "Your deposit payment has not been completed yet, so your appointment remains Pending. Please try again to confirm your slot.",
    appointment,
  };
}

function validateCardInput(card) {
  const holderName = String(card?.name || "").trim();
  const digits = String(card?.number || "").replace(/\D/g, "");
  const expiry = String(card?.expiry || "").trim();
  const cvc = String(card?.cvc || "").replace(/\D/g, "");

  if (!holderName) {
    return { ok: false, error: "Please enter the cardholder name." };
  }

  if (digits.length !== 16) {
    return { ok: false, error: "Please enter a valid 16-digit test card number." };
  }

  const expiryMatch = /^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/.exec(expiry);
  if (!expiryMatch) {
    return { ok: false, error: "Please enter card expiry in MM/YY format." };
  }

  const expMonth = Number(expiryMatch[1]);
  const expYear = 2000 + Number(expiryMatch[2]);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (expYear < currentYear || (expYear === currentYear && expMonth < currentMonth)) {
    return { ok: false, error: "This card has expired. Please use a future expiry date." };
  }

  if (cvc.length < 3 || cvc.length > 4) {
    return { ok: false, error: "Please enter a valid 3 or 4 digit CVC." };
  }

  const testCard = SANDBOX_TEST_CARDS[digits];
  if (!testCard) {
    return {
      ok: false,
      error:
        "Sandbox test mode only: please use Stripe test card 4242 4242 4242 4242 (approved) or 4000 0000 0000 0002 (declined). Never enter a real credit card.",
    };
  }

  return {
    ok: true,
    last4: digits.slice(-4),
    brand: testCard.brand,
    outcome: testCard.outcome,
    stripeTestPm: testCard.stripeTestPm,
  };
}

/**
 * Process an AED 100 refundable deposit using inline sandbox test card details.
 * Raw card numbers and CVC are NEVER stored in the database.
 */
async function processSandboxCardDeposit({
  booking,
  card,
  stripeClient = null,
  db = defaultDb,
}) {
  const cleanSpecialty = String(booking?.specialty || "").trim();
  const cleanDoctor = String(booking?.doctor || "").trim();
  const cleanDatetime = String(booking?.appointment_datetime || "").trim();
  const cleanName = String(booking?.patient_name || "").trim();
  const cleanPhone = String(booking?.patient_phone || "").trim();
  const cleanEmail = String(booking?.patient_email || "").trim().toLowerCase();

  if (
    !cleanSpecialty ||
    !cleanDoctor ||
    !cleanDatetime ||
    !cleanName ||
    !cleanPhone ||
    !cleanEmail
  ) {
    return {
      ok: false,
      statusCode: 400,
      paid: false,
      error: "Please complete specialty, doctor, date/time, name, phone, and email.",
    };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return {
      ok: false,
      statusCode: 400,
      paid: false,
      error: "Please enter a valid email address.",
    };
  }

  // Block live Stripe keys even on the inline card route
  const rawKey = String(process.env.STRIPE_SECRET_KEY || "").trim();
  if (rawKey && !rawKey.startsWith("sk_test_")) {
    return {
      ok: false,
      statusCode: 400,
      paid: false,
      error:
        "Invalid Stripe key: STRIPE_SECRET_KEY must start with sk_test_ (sandbox test mode only — live keys are blocked).",
    };
  }

  const cardCheck = validateCardInput(card);
  if (!cardCheck.ok) {
    return {
      ok: false,
      statusCode: 400,
      paid: false,
      error: cardCheck.error,
    };
  }

  // 1. Save appointment first as "Pending"
  const pendingAppointment = db.createPendingAppointment({
    specialty: cleanSpecialty,
    doctor: cleanDoctor,
    appointment_datetime: cleanDatetime,
    patient_name: cleanName,
    patient_phone: cleanPhone,
    patient_email: cleanEmail,
  });

  // 2. Process via Stripe sandbox PaymentIntent if sk_test_ key / client is available,
  //    or via local sandbox test-card processor otherwise
  let stripe = stripeClient;
  if (!stripe && rawKey.startsWith("sk_test_")) {
    stripe = new Stripe(rawKey);
  }

  let isPaid = false;
  let referenceId = `card_test_${Date.now().toString(36)}`;
  let declineMessage =
    "Test card was declined. Payment was not completed, so your appointment remains Pending.";

  if (stripe && stripe.paymentIntents && typeof stripe.paymentIntents.create === "function") {
    try {
      const pi = await stripe.paymentIntents.create({
        amount: DEPOSIT_AMOUNT_FILS,
        currency: DEPOSIT_CURRENCY,
        payment_method: cardCheck.stripeTestPm,
        confirm: true,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "never",
        },
        receipt_email: cleanEmail,
        description: `AED 100 Refundable Consultation Deposit — ${cleanSpecialty} with ${cleanDoctor}`,
        metadata: {
          appointment_id: pendingAppointment.id,
          specialty: cleanSpecialty,
          doctor: cleanDoctor,
        },
      });
      referenceId = pi.id;
      isPaid = pi.status === "succeeded";
    } catch (err) {
      isPaid = false;
      if (err && err.message) {
        declineMessage = `${err.message} Your appointment remains Pending.`;
      }
    }
  } else {
    isPaid = cardCheck.outcome === "paid";
  }

  db.setStripeSessionId(pendingAppointment.id, referenceId);

  if (isPaid) {
    const bookedAppointment = db.updateAppointmentStatusById(
      pendingAppointment.id,
      "Booked"
    );
    return {
      ok: true,
      statusCode: 200,
      paid: true,
      cardLast4: cardCheck.last4,
      cardBrand: cardCheck.brand,
      appointment: bookedAppointment,
    };
  }

  const unchanged = db.findAppointmentById(pendingAppointment.id);
  return {
    ok: false,
    statusCode: 402,
    paid: false,
    cardLast4: cardCheck.last4,
    cardBrand: cardCheck.brand,
    error: declineMessage,
    appointment: unchanged,
  };
}

/**
 * Create a Stripe Checkout Session for an existing Pending appointment
 * (used by the "Pay AED 100 with Stripe" button on My Appointments).
 */
async function createCheckoutForExistingAppointment({
  appointmentId,
  baseUrl,
  stripeClient = null,
  db = defaultDb,
}) {
  const appointment = db.findAppointmentById(String(appointmentId || "").trim());
  if (!appointment) {
    return { ok: false, statusCode: 404, error: "Appointment not found." };
  }

  if (String(appointment.status).toLowerCase() === "booked") {
    return {
      ok: false,
      statusCode: 400,
      error: "This appointment is already paid and booked.",
    };
  }

  if (String(appointment.status).toLowerCase() === "cancelled") {
    return {
      ok: false,
      statusCode: 400,
      error: "Cannot pay for a cancelled appointment.",
    };
  }

  let stripe = stripeClient;
  if (!stripe) {
    const check = getSandboxStripeClient();
    if (!check.ok) {
      return { ok: false, statusCode: 400, error: check.error };
    }
    stripe = check.stripe;
  }

  const cleanBaseUrl = String(baseUrl || "http://localhost:8080").replace(/\/+$/, "");
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: appointment.patient_email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: DEPOSIT_CURRENCY,
          unit_amount: DEPOSIT_AMOUNT_FILS,
          product_data: {
            name: "Refundable Consultation Deposit — Lakeside Medical Clinic",
            description: `${appointment.specialty} with ${appointment.doctor} (${formatAppointmentDatetime(
              appointment.appointment_datetime
            )})`,
          },
        },
      },
    ],
    metadata: {
      appointment_id: appointment.id,
      specialty: appointment.specialty,
      doctor: appointment.doctor,
    },
    success_url: `${cleanBaseUrl}/booking-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${cleanBaseUrl}/booking`,
  });

  const savedAppointment = db.setStripeSessionId(appointment.id, session.id);

  return {
    ok: true,
    statusCode: 200,
    url: session.url,
    sessionId: session.id,
    appointment: savedAppointment,
  };
}

module.exports = {
  DEPOSIT_AMOUNT_FILS,
  DEPOSIT_CURRENCY,
  getSandboxStripeClient,
  formatAppointmentDatetime,
  createDepositCheckout,
  verifyAndFinalizePayment,
  processSandboxCardDeposit,
  createCheckoutForExistingAppointment,
};
