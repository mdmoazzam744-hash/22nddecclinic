import { getCurrentSession, upsertAppointment } from "/api/storage.js";

const siteHeader = document.getElementById("site-header");
const navAuthLink = document.getElementById("nav-auth-link");
const navAdminItem = document.getElementById("nav-admin-item");
  const menuToggle = document.getElementById("menu-toggle");
  const primaryNav = document.getElementById("primary-nav");
  const navLinks = document.querySelectorAll(".nav-link");
  const bookingModal = document.getElementById("booking-modal");
  const modalClose = document.getElementById("modal-close");
  const openBookingButtons = document.querySelectorAll("[data-open-booking]");
  const statusPill = document.getElementById("clinic-status-pill");

  // Multi-step booking elements
  const bookingStepper = document.getElementById("booking-stepper");
  const bookingFlowBody = document.getElementById("booking-flow-body");
  const bookingConfirmation = document.getElementById("booking-confirmation");
  const stepPanels = document.querySelectorAll(".booking-step");
  const stepperItems = document.querySelectorAll("[data-step-indicator]");
  const specialtyButtons = document.querySelectorAll("[data-select-specialty]");
  const doctorChoiceList = document.getElementById("doctor-choice-list");
  const step2Subtext = document.getElementById("step-2-subtext");
  const bookingDateInput = document.getElementById("booking-date");
  const bookingDateNotice = document.getElementById("booking-date-notice");
  const timeSlotsWrapper = document.getElementById("time-slots-wrapper");
  const slotsMorning = document.getElementById("slots-morning");
  const slotsAfternoon = document.getElementById("slots-afternoon");
  const slotsEvening = document.getElementById("slots-evening");
  const bookingForm = document.getElementById("modal-booking-form");
  const bookingNameInput = document.getElementById("booking-name");
  const bookingPhoneInput = document.getElementById("booking-phone");
  const bookingEmailInput = document.getElementById("booking-email");
  const stepFeedback = document.getElementById("booking-step-feedback");
  const backBtn = document.getElementById("booking-back-btn");
  const nextBtn = document.getElementById("booking-next-btn");
  const confirmBtn = document.getElementById("booking-confirm-btn");
  const stripeFooterBtn = document.getElementById("booking-stripe-btn");
  const anotherBtn = document.getElementById("booking-another-btn");
  const doneBtn = document.getElementById("booking-done-btn");
  const cancelNotice = document.getElementById("booking-cancel-notice");
  const paymentMethodTabs = document.querySelectorAll("[data-payment-method]");
  const cardDetailsPanel = document.getElementById("card-details-panel");
  const stripeRedirectPanel = document.getElementById("stripe-redirect-panel");
  const fillTestCardBtn = document.getElementById("fill-test-card-btn");
  const cardNameInput = document.getElementById("card-name");
  const cardNumberInput = document.getElementById("card-number");
  const cardExpiryInput = document.getElementById("card-expiry");
  const cardCvcInput = document.getElementById("card-cvc");

  const DOCTORS_BY_SPECIALTY = {
    "General Physician": [
      {
        name: "Dr. Sara Ahmed",
        initials: "SA",
        role: "MBBS, Family Medicine · General Physician",
        availability: "Mon–Sat · 9:00 AM – 9:00 PM",
      },
    ],
    ENT: [
      {
        name: "Dr. Omar Khan",
        initials: "OK",
        role: "MD, Otolaryngology · ENT Specialist",
        availability: "Mon–Sat · 9:00 AM – 9:00 PM",
      },
    ],
    Dentist: [
      {
        name: "Dr. Lina Haddad",
        initials: "LH",
        role: "DDS, Restorative & Cosmetic · Dentist",
        availability: "Mon–Sat · 9:00 AM – 9:00 PM",
      },
    ],
    Cardiologist: [
      {
        name: "Dr. Raj Mehta",
        initials: "RM",
        role: "MD, FACC · Consultant Cardiologist",
        availability: "Mon–Sat · 9:00 AM – 9:00 PM",
      },
    ],
  };

  let lastFocusedTrigger = null;

  const bookingState = {
    step: 1,
    specialty: "",
    doctor: "",
    date: "",
    time: "",
    paymentMethod: "card",
  };

  // =========================================================================
  // Sticky Navbar & Mobile Menu
  // =========================================================================
  function updateNavbarState() {
    if (siteHeader) {
      siteHeader.classList.toggle("is-scrolled", window.scrollY > 8);
    }

    const scrollPosition = window.scrollY + 120;
    let currentSectionId = "home";

    ["home", "specialties", "about", "contact"].forEach((id) => {
      const section = document.getElementById(id);
      if (section && section.offsetTop <= scrollPosition) {
        currentSectionId = id;
      }
    });

    navLinks.forEach((link) => {
      const href = link.getAttribute("href") || "";
      if (!href.startsWith("#")) return;
      const targetId = href.replace("#", "");
      link.classList.toggle("is-active", targetId === currentSectionId);
    });
  }

  function syncAuthNav() {
    if (!navAuthLink) return;
    const session = getCurrentSession();
    if (session) {
      navAuthLink.textContent = "My Appointments";
      navAuthLink.setAttribute("href", "my-appointments.html");
    } else {
      navAuthLink.textContent = "Patient Login";
      navAuthLink.setAttribute("href", "login.html");
    }
  }

  async function syncAdminNav() {
    if (!navAdminItem) return;
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        navAdminItem.hidden = true;
        return;
      }
      const data = await res.json();
      navAdminItem.hidden = !(data.authenticated && data.user?.role === "admin");
    } catch {
      navAdminItem.hidden = true;
    }
  }

  syncAuthNav();
  syncAdminNav();
  window.addEventListener("storage", syncAuthNav);

  window.addEventListener("scroll", updateNavbarState, { passive: true });
  updateNavbarState();

  if (menuToggle && primaryNav) {
    menuToggle.addEventListener("click", () => {
      const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
      menuToggle.setAttribute("aria-expanded", String(!isOpen));
      primaryNav.classList.toggle("is-open", !isOpen);
    });

    primaryNav.querySelectorAll("a, button").forEach((item) => {
      item.addEventListener("click", () => {
        menuToggle.setAttribute("aria-expanded", "false");
        primaryNav.classList.remove("is-open");
      });
    });
  }

  // =========================================================================
  // Date Helpers & Live Clinic Status (Dubai Time)
  // =========================================================================
  function toIsoDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseIsoDate(dateStr) {
    const [year, month, day] = dateStr.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return "—";
    const dateObj = parseIsoDate(dateStr);
    return dateObj.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  function getNextOpenDateIso() {
    const dateObj = new Date();
    if (dateObj.getDay() === 0) {
      dateObj.setDate(dateObj.getDate() + 1);
    }
    return toIsoDate(dateObj);
  }

  const todayIso = toIsoDate(new Date());
  document.querySelectorAll('input[type="date"]').forEach((dateInput) => {
    dateInput.min = todayIso;
  });

  function updateClinicStatus() {
    if (!statusPill) return;
    try {
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Dubai",
        weekday: "short",
        hour: "numeric",
        hour12: false,
      });
      const parts = formatter.formatToParts(new Date());
      const weekday = parts.find((p) => p.type === "weekday")?.value;
      const hour = Number(parts.find((p) => p.type === "hour")?.value);

      const isSunday = weekday === "Sun";
      const isOpenNow = !isSunday && hour >= 9 && hour < 21;

      if (isOpenNow) {
        statusPill.textContent = "Open now · Until 9pm";
        statusPill.classList.remove("is-closed");
      } else if (isSunday) {
        statusPill.textContent = "Closed today · Opens Mon 9am";
        statusPill.classList.add("is-closed");
      } else {
        statusPill.textContent = "Closed now · Mon–Sat 9am–9pm";
        statusPill.classList.add("is-closed");
      }
    } catch {
      statusPill.textContent = "Mon–Sat 9am–9pm";
    }
  }
  updateClinicStatus();

  // =========================================================================
  // 4-Step Booking Flow Logic
  // =========================================================================
  function clearStepFeedback() {
    if (!stepFeedback) return;
    stepFeedback.textContent = "";
    stepFeedback.className = "form-feedback booking-step-feedback";
  }

  function showStepError(message) {
    if (!stepFeedback) return;
    stepFeedback.textContent = message;
    stepFeedback.className = "form-feedback booking-step-feedback is-error";
  }

  function formatSlotLabel(hour24, minute) {
    const period = hour24 >= 12 ? "PM" : "AM";
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    const minStr = String(minute).padStart(2, "0");
    return `${hour12}:${minStr} ${period}`;
  }

  function buildAppointmentDatetime(dateStr, timeLabel) {
    const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(timeLabel.trim());
    if (!match) return `${dateStr}T09:00:00+04:00`;
    let hour = Number(match[1]);
    const minute = match[2];
    const period = match[3].toUpperCase();
    if (period === "PM" && hour !== 12) hour += 12;
    if (period === "AM" && hour === 12) hour = 0;
    const hourStr = String(hour).padStart(2, "0");
    return `${dateStr}T${hourStr}:${minute}:00+04:00`;
  }

  function formatTimestamp(isoString) {
    try {
      return new Date(isoString).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return isoString;
    }
  }

  // Generate 30-minute time slots from 9:00 AM to 9:00 PM
  function renderTimeSlots() {
    if (!slotsMorning || !slotsAfternoon || !slotsEvening) return;
    slotsMorning.innerHTML = "";
    slotsAfternoon.innerHTML = "";
    slotsEvening.innerHTML = "";

    for (let totalMinutes = 9 * 60; totalMinutes <= 21 * 60; totalMinutes += 30) {
      const hour = Math.floor(totalMinutes / 60);
      const minute = totalMinutes % 60;
      const label = formatSlotLabel(hour, minute);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "time-slot-btn";
      btn.textContent = label;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(bookingState.time === label));
      if (bookingState.time === label) {
        btn.classList.add("is-selected");
      }

      btn.addEventListener("click", () => {
        bookingState.time = label;
        document.querySelectorAll(".time-slot-btn").forEach((slotBtn) => {
          const selected = slotBtn.textContent === label;
          slotBtn.classList.toggle("is-selected", selected);
          slotBtn.setAttribute("aria-checked", String(selected));
        });
        clearStepFeedback();
      });

      if (hour < 12) {
        slotsMorning.appendChild(btn);
      } else if (hour < 17) {
        slotsAfternoon.appendChild(btn);
      } else {
        slotsEvening.appendChild(btn);
      }
    }
  }

  function renderDoctorsForSpecialty(specialty) {
    if (!doctorChoiceList) return;
    const doctors = DOCTORS_BY_SPECIALTY[specialty] || [];
    doctorChoiceList.innerHTML = "";

    if (step2Subtext) {
      step2Subtext.textContent = specialty
        ? `Available ${specialty} doctor at Lakeside Medical Clinic:`
        : "Select your specialist for this appointment.";
    }

    doctors.forEach((doc) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "doctor-card";
      btn.setAttribute("role", "radio");

      const isSelected = bookingState.doctor === doc.name;
      btn.classList.toggle("is-selected", isSelected);
      btn.setAttribute("aria-checked", String(isSelected));

      btn.innerHTML = `
        <span class="doctor-avatar" aria-hidden="true">${doc.initials}</span>
        <span class="doctor-info">
          <span class="doctor-name">${doc.name}</span>
          <span class="doctor-role">${doc.role}</span>
          <span class="doctor-badge">${doc.availability}</span>
        </span>
        <span class="doctor-check" aria-hidden="true">${isSelected ? "✓" : ""}</span>
      `;

      btn.addEventListener("click", () => {
        bookingState.doctor = doc.name;
        doctorChoiceList.querySelectorAll(".doctor-card").forEach((card) => {
          const selected = card === btn;
          card.classList.toggle("is-selected", selected);
          card.setAttribute("aria-checked", String(selected));
          const check = card.querySelector(".doctor-check");
          if (check) check.textContent = selected ? "✓" : "";
        });
        clearStepFeedback();
      });

      doctorChoiceList.appendChild(btn);
    });
  }

  function validateSelectedDate() {
    if (!bookingDateInput || !bookingDateNotice || !timeSlotsWrapper) return false;
    const dateStr = bookingDateInput.value;
    bookingState.date = dateStr;

    if (!dateStr) {
      bookingDateNotice.hidden = true;
      timeSlotsWrapper.hidden = false;
      return false;
    }

    const selectedDate = parseIsoDate(dateStr);
    if (selectedDate.getDay() === 0) {
      bookingState.time = "";
      bookingDateNotice.textContent =
        "Lakeside Medical Clinic is closed on Sundays. Please choose a date from Monday to Saturday.";
      bookingDateNotice.hidden = false;
      timeSlotsWrapper.hidden = true;
      return false;
    }

    bookingDateNotice.hidden = true;
    timeSlotsWrapper.hidden = false;
    return true;
  }

  function updateSummaryPanel() {
    const summarySpecialty = document.getElementById("summary-specialty");
    const summaryDoctor = document.getElementById("summary-doctor");
    const summaryDate = document.getElementById("summary-date");
    const summaryTime = document.getElementById("summary-time");
    const summaryPatient = document.getElementById("summary-patient");
    const summaryPhone = document.getElementById("summary-phone");
    const summaryEmail = document.getElementById("summary-email");

    if (summarySpecialty) summarySpecialty.textContent = bookingState.specialty || "—";
    if (summaryDoctor) summaryDoctor.textContent = bookingState.doctor || "—";
    if (summaryDate) summaryDate.textContent = formatDisplayDate(bookingState.date);
    if (summaryTime) summaryTime.textContent = bookingState.time || "—";
    if (summaryPatient) summaryPatient.textContent = bookingNameInput?.value.trim() || "—";
    if (summaryPhone) summaryPhone.textContent = bookingPhoneInput?.value.trim() || "—";
    if (summaryEmail) summaryEmail.textContent = bookingEmailInput?.value.trim() || "—";
  }

  [bookingNameInput, bookingPhoneInput, bookingEmailInput].forEach((inputEl) => {
    if (inputEl) {
      inputEl.addEventListener("input", updateSummaryPanel);
    }
  });

  function renderStep(stepNumber) {
    bookingState.step = stepNumber;
    clearStepFeedback();

    stepPanels.forEach((panel) => {
      panel.hidden = Number(panel.dataset.step) !== stepNumber;
    });

    stepperItems.forEach((item) => {
      const idx = Number(item.dataset.stepIndicator);
      const isCompleted = idx < stepNumber;
      const isActive = idx === stepNumber;
      item.classList.toggle("is-completed", isCompleted);
      item.classList.toggle("is-active", isActive);
      const numEl = item.querySelector(".stepper-num");
      if (numEl) {
        numEl.textContent = isCompleted ? "✓" : String(idx);
      }
      const btn = item.querySelector(".stepper-btn");
      if (btn) {
        btn.disabled = idx > stepNumber;
        btn.setAttribute("aria-current", isActive ? "step" : "false");
      }
    });

    if (stepNumber === 2) {
      renderDoctorsForSpecialty(bookingState.specialty);
    } else if (stepNumber === 3) {
      if (!bookingState.date && bookingDateInput) {
        bookingState.date = getNextOpenDateIso();
        bookingDateInput.value = bookingState.date;
      }
      validateSelectedDate();
      renderTimeSlots();
    } else if (stepNumber === 4) {
      updateSummaryPanel();
    }

    if (backBtn) backBtn.hidden = stepNumber === 1;
    if (nextBtn) nextBtn.hidden = stepNumber === 4;
    updateStep4Buttons();
  }

  function updateStep4Buttons() {
    const isStep4 = bookingState.step === 4;
    const isStripe = bookingState.paymentMethod === "stripe_checkout";
    if (confirmBtn) confirmBtn.hidden = !isStep4 || isStripe;
    if (stripeFooterBtn) stripeFooterBtn.hidden = !isStep4 || !isStripe;
  }

  function selectSpecialty(specialty) {
    if (bookingState.specialty !== specialty) {
      bookingState.specialty = specialty;
      const doctors = DOCTORS_BY_SPECIALTY[specialty] || [];
      bookingState.doctor = doctors.length === 1 ? doctors[0].name : "";
    }

    specialtyButtons.forEach((btn) => {
      const selected = btn.dataset.selectSpecialty === specialty;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
    });
    clearStepFeedback();
  }

  specialtyButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectSpecialty(btn.dataset.selectSpecialty || "");
    });
  });

  if (bookingDateInput) {
    bookingDateInput.addEventListener("change", () => {
      validateSelectedDate();
      renderTimeSlots();
      clearStepFeedback();
    });
  }

  stepperItems.forEach((item) => {
    const jumpBtn = item.querySelector("[data-jump-step]");
    if (!jumpBtn) return;
    jumpBtn.addEventListener("click", () => {
      const targetStep = Number(jumpBtn.dataset.jumpStep);
      if (targetStep < bookingState.step) {
        renderStep(targetStep);
      }
    });
  });

  if (backBtn) {
    backBtn.addEventListener("click", () => {
      if (bookingState.step > 1) {
        renderStep(bookingState.step - 1);
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      if (bookingState.step === 1) {
        if (!bookingState.specialty) {
          showStepError("Please choose a specialty to continue.");
          return;
        }
        renderStep(2);
      } else if (bookingState.step === 2) {
        if (!bookingState.doctor) {
          showStepError("Please choose a doctor to continue.");
          return;
        }
        renderStep(3);
      } else if (bookingState.step === 3) {
        if (!validateSelectedDate()) {
          showStepError("Please choose an open clinic date (Monday to Saturday).");
          return;
        }
        if (!bookingState.time) {
          showStepError("Please choose a 30-minute time slot to continue.");
          return;
        }
        renderStep(4);
      }
    });
  }

  function setPaymentMethod(method) {
    bookingState.paymentMethod = method === "stripe_checkout" ? "stripe_checkout" : "card";
    paymentMethodTabs.forEach((tab) => {
      const selected = tab.dataset.paymentMethod === bookingState.paymentMethod;
      tab.classList.toggle("is-selected", selected);
      tab.setAttribute("aria-checked", String(selected));
    });
    if (cardDetailsPanel) {
      cardDetailsPanel.hidden = bookingState.paymentMethod !== "card";
    }
    if (stripeRedirectPanel) {
      stripeRedirectPanel.hidden = bookingState.paymentMethod !== "stripe_checkout";
    }
    updateStep4Buttons();
    clearStepFeedback();
  }

  paymentMethodTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      setPaymentMethod(tab.dataset.paymentMethod || "card");
    });
  });

  // Format card number in groups of 4 digits
  if (cardNumberInput) {
    cardNumberInput.addEventListener("input", () => {
      const digits = cardNumberInput.value.replace(/\D/g, "").slice(0, 16);
      cardNumberInput.value = digits.replace(/(\d{4})(?=\d)/g, "$1 ");
    });
  }

  // Format expiry as MM/YY
  if (cardExpiryInput) {
    cardExpiryInput.addEventListener("input", () => {
      const digits = cardExpiryInput.value.replace(/\D/g, "").slice(0, 4);
      cardExpiryInput.value =
        digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
    });
  }

  // Digits only for CVC
  if (cardCvcInput) {
    cardCvcInput.addEventListener("input", () => {
      cardCvcInput.value = cardCvcInput.value.replace(/\D/g, "").slice(0, 4);
    });
  }

  if (fillTestCardBtn) {
    fillTestCardBtn.addEventListener("click", () => {
      if (cardNameInput) {
        cardNameInput.value =
          bookingNameInput?.value.trim() || "Amina Al Mansoori";
      }
      if (cardNumberInput) cardNumberInput.value = "4242 4242 4242 4242";
      if (cardExpiryInput) cardExpiryInput.value = "12/28";
      if (cardCvcInput) cardCvcInput.value = "424";
      clearStepFeedback();
    });
  }

  function showInlineConfirmation(saved, depositText) {
    const refEl = document.getElementById("confirm-ref");
    const statusEl = document.getElementById("confirm-status");
    const patientEl = document.getElementById("confirm-patient");
    const phoneEl = document.getElementById("confirm-phone");
    const emailEl = document.getElementById("confirm-email");
    const specialtyEl = document.getElementById("confirm-specialty");
    const doctorEl = document.getElementById("confirm-doctor");
    const dateTimeEl = document.getElementById("confirm-datetime");
    const depositEl = document.getElementById("confirm-deposit");
    const createdAtEl = document.getElementById("confirm-created-at");

    if (refEl) refEl.textContent = saved.id;
    if (statusEl) statusEl.textContent = saved.status;
    if (patientEl) patientEl.textContent = saved.patient_name;
    if (phoneEl) phoneEl.textContent = saved.patient_phone;
    if (emailEl) emailEl.textContent = saved.patient_email;
    if (specialtyEl) specialtyEl.textContent = saved.specialty;
    if (doctorEl) doctorEl.textContent = saved.doctor;
    if (dateTimeEl) {
      dateTimeEl.textContent = `${formatDisplayDate(bookingState.date)} at ${bookingState.time}`;
    }
    if (depositEl) depositEl.textContent = depositText;
    if (createdAtEl) createdAtEl.textContent = formatTimestamp(saved.created_at);

    if (bookingFlowBody) bookingFlowBody.hidden = true;
    if (bookingStepper) bookingStepper.hidden = true;
    if (bookingConfirmation) bookingConfirmation.hidden = false;
  }

  async function startStripeHostedCheckout(bookingPayload, triggerBtn = null) {
    const activeBtn = triggerBtn || stripeFooterBtn || confirmBtn;
    const originalHtml = activeBtn ? activeBtn.innerHTML : "";
    if (activeBtn) {
      activeBtn.disabled = true;
      activeBtn.textContent = "Redirecting to Stripe...";
    }

    try {
      const response = await fetch("/api/bookings/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bookingPayload),
      });

      const payload = await response.json().catch(() => ({}));

      if (!response.ok || !payload.url) {
        showStepError(
          payload.error ||
            "Could not create Stripe sandbox checkout. Please check your server configuration."
        );
        return;
      }

      if (payload.appointment) {
        upsertAppointment(payload.appointment);
      }

      // Redirect patient to the Stripe-hosted checkout page
      window.location.href = payload.url;
    } catch {
      showStepError(
        "Unable to reach the booking server. Make sure the Express server is running."
      );
    } finally {
      if (activeBtn) {
        activeBtn.disabled = false;
        activeBtn.innerHTML = originalHtml;
      }
    }
  }

  async function submitFinalBooking(forceMethod = null, triggerBtn = null) {
    clearStepFeedback();
    const name = bookingNameInput ? bookingNameInput.value.trim() : "";
    const phone = bookingPhoneInput ? bookingPhoneInput.value.trim() : "";
    const email = bookingEmailInput ? bookingEmailInput.value.trim() : "";
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!name || !phone || !email) {
      showStepError("Please enter your name, phone number, and email address.");
      return;
    }

    if (!emailPattern.test(email)) {
      showStepError("Please enter a valid email address.");
      return;
    }

    const appointmentDatetime = buildAppointmentDatetime(
      bookingState.date,
      bookingState.time
    );

    const bookingPayload = {
      specialty: bookingState.specialty,
      doctor: bookingState.doctor,
      appointment_datetime: appointmentDatetime,
      patient_name: name,
      patient_phone: phone,
      patient_email: email,
    };

    const chosenMethod = forceMethod || bookingState.paymentMethod;

    if (chosenMethod === "stripe_checkout") {
      await startStripeHostedCheckout(bookingPayload, triggerBtn);
      return;
    }

    const card = {
      name: cardNameInput ? cardNameInput.value.trim() : "",
      number: cardNumberInput ? cardNumberInput.value.trim() : "",
      expiry: cardExpiryInput ? cardExpiryInput.value.trim() : "",
      cvc: cardCvcInput ? cardCvcInput.value.trim() : "",
    };

    if (!card.name || !card.number || !card.expiry || !card.cvc) {
      showStepError(
        "Please fill in all card details (or click 'Fill test card', or use 'Pay AED 100 with Stripe')."
      );
      return;
    }

    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Processing deposit...";
    }

    try {
      const response = await fetch("/api/bookings/pay-by-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...bookingPayload, card }),
      });

      const payload = await response.json().catch(() => ({}));

      if (payload.appointment) {
        upsertAppointment(payload.appointment);
      }

      if (!response.ok || !payload.paid || !payload.appointment) {
        showStepError(
          payload.error ||
            "Payment could not be completed. Your appointment remains Pending."
        );
        return;
      }

      const cardSummary = payload.cardLast4
        ? `AED 100.00 Paid · ${payload.cardBrand || "Card"} •••• ${payload.cardLast4}`
        : "AED 100.00 Paid (Refundable)";

      showInlineConfirmation(payload.appointment, cardSummary);
    } catch {
      showStepError(
        "Unable to reach the booking server. Make sure the Express server is running."
      );
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Confirm booking";
      }
    }
  }

  if (confirmBtn) {
    confirmBtn.addEventListener("click", () => submitFinalBooking());
  }

  if (stripeFooterBtn) {
    stripeFooterBtn.addEventListener("click", () => {
      setPaymentMethod("stripe_checkout");
      submitFinalBooking("stripe_checkout", stripeFooterBtn);
    });
  }

  if (bookingForm) {
    bookingForm.addEventListener("submit", (event) => {
      event.preventDefault();
      submitFinalBooking();
    });
  }

  function resetBookingFlow(preselectedSpecialty = "") {
    bookingState.specialty = "";
    bookingState.doctor = "";
    bookingState.date = getNextOpenDateIso();
    bookingState.time = "";

    if (bookingForm) bookingForm.reset();
    if (bookingDateInput) bookingDateInput.value = bookingState.date;
    if (cancelNotice) cancelNotice.hidden = true;
    setPaymentMethod("card");

    const session = getCurrentSession();
    if (session) {
      if (bookingEmailInput) bookingEmailInput.value = session.email;
      if (bookingNameInput && session.name) bookingNameInput.value = session.name;
    }

    const viewAllLink = document.getElementById("booking-view-all-link");
    if (viewAllLink) {
      viewAllLink.setAttribute("href", session ? "my-appointments.html" : "login.html");
      viewAllLink.textContent = session ? "My Appointments" : "Patient Login";
    }

    specialtyButtons.forEach((btn) => {
      btn.classList.remove("is-selected");
      btn.setAttribute("aria-checked", "false");
    });

    if (bookingFlowBody) bookingFlowBody.hidden = false;
    if (bookingStepper) bookingStepper.hidden = false;
    if (bookingConfirmation) bookingConfirmation.hidden = true;

    if (preselectedSpecialty && DOCTORS_BY_SPECIALTY[preselectedSpecialty]) {
      selectSpecialty(preselectedSpecialty);
      renderStep(2);
    } else {
      renderStep(1);
    }
  }

  function openModal(specialty = "", trigger = null) {
    if (!bookingModal) return;
    lastFocusedTrigger = trigger;
    resetBookingFlow(specialty);
    bookingModal.hidden = false;
    document.body.style.overflow = "hidden";
    if (modalClose) modalClose.focus();
  }

  function closeModal() {
    if (!bookingModal) return;
    bookingModal.hidden = true;
    document.body.style.overflow = "";
    if (lastFocusedTrigger && typeof lastFocusedTrigger.focus === "function") {
      lastFocusedTrigger.focus();
    }
  }

  openBookingButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      openModal(btn.dataset.specialty || "", btn);
    });
  });

  // Auto-open booking modal when navigated with ?book=1 or /booking (Stripe cancel URL)
  const urlParams = new URLSearchParams(window.location.search);
  const isBookingCancelRoute = window.location.pathname === "/booking";
  if (urlParams.get("book") === "1" || isBookingCancelRoute) {
    openModal(urlParams.get("specialty") || "", null);
    if (cancelNotice && isBookingCancelRoute) {
      cancelNotice.hidden = false;
    }
  }

  if (modalClose) modalClose.addEventListener("click", closeModal);
  if (doneBtn) doneBtn.addEventListener("click", closeModal);
  if (anotherBtn) {
    anotherBtn.addEventListener("click", () => {
      resetBookingFlow("");
    });
  }

  if (bookingModal) {
    bookingModal.addEventListener("click", (event) => {
      if (event.target === bookingModal) {
        closeModal();
      }
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && bookingModal && !bookingModal.hidden) {
      closeModal();
    }
  });

  // =========================================================================
  // Contact Section Quick Request Form
  // =========================================================================
  const contactForm = document.getElementById("contact-booking-form");
  const contactFeedback = document.getElementById("contact-form-feedback");

  if (contactForm && contactFeedback) {
    contactForm.addEventListener("submit", (event) => {
      event.preventDefault();
      contactFeedback.className = "form-feedback";

      const data = new FormData(contactForm);
      const name = String(data.get("name") || "").trim();
      const phone = String(data.get("phone") || "").trim();
      const specialty = String(data.get("specialty") || "").trim();
      const dateStr = String(data.get("date") || "").trim();

      if (!name || !phone || !specialty || !dateStr) {
        contactFeedback.textContent =
          "Please fill in your name, phone number, specialty, and preferred date.";
        contactFeedback.classList.add("is-error");
        return;
      }

      const selectedDate = parseIsoDate(dateStr);
      if (selectedDate.getDay() === 0) {
        contactFeedback.textContent =
          "Lakeside Medical Clinic is closed on Sundays. Please select a day from Monday to Saturday.";
        contactFeedback.classList.add("is-error");
        return;
      }

      contactFeedback.textContent = `Thank you, ${name}. Your ${specialty} appointment request for ${formatDisplayDate(dateStr)} has been received — we will call ${phone} shortly to confirm.`;
      contactFeedback.classList.add("is-success");
      contactForm.reset();
    });
  }
