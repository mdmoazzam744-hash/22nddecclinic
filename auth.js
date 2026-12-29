import {
  DEMO_ACCOUNT,
  ensureDemoAccount,
  getCurrentSession,
  loginUser,
  signUpUser,
} from "/api/storage.js";

// Seed demo user & sample appointment on this device
ensureDemoAccount();

// Redirect straight to My Appointments if already logged in
if (getCurrentSession()) {
  window.location.replace("my-appointments.html");
}

const menuToggle = document.getElementById("menu-toggle");
const primaryNav = document.getElementById("primary-nav");
const tabLogin = document.getElementById("tab-login");
const tabSignup = document.getElementById("tab-signup");
const panelLogin = document.getElementById("panel-login");
const panelSignup = document.getElementById("panel-signup");
const loginFeedback = document.getElementById("login-feedback");
const signupFeedback = document.getElementById("signup-feedback");
const fillDemoBtn = document.getElementById("fill-demo-btn");
const loginEmailInput = document.getElementById("login-email");
const loginPasswordInput = document.getElementById("login-password");
const navAdminItem = document.getElementById("nav-admin-item");

async function syncAdminNav() {
  if (!navAdminItem) return;
  try {
    const res = await fetch("/api/auth/me");
    if (!res.ok) return;
    const data = await res.json();
    navAdminItem.hidden = !(data.authenticated && data.user?.role === "admin");
  } catch {
    navAdminItem.hidden = true;
  }
}
syncAdminNav();

if (menuToggle && primaryNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isOpen));
    primaryNav.classList.toggle("is-open", !isOpen);
  });
}

function switchTab(mode) {
  const isLogin = mode === "login";
  if (tabLogin && tabSignup && panelLogin && panelSignup) {
    tabLogin.classList.toggle("is-active", isLogin);
    tabLogin.setAttribute("aria-selected", String(isLogin));
    tabSignup.classList.toggle("is-active", !isLogin);
    tabSignup.setAttribute("aria-selected", String(!isLogin));

    panelLogin.hidden = !isLogin;
    panelSignup.hidden = isLogin;
  }
  if (loginFeedback) {
    loginFeedback.textContent = "";
    loginFeedback.className = "form-feedback";
  }
  if (signupFeedback) {
    signupFeedback.textContent = "";
    signupFeedback.className = "form-feedback";
  }
}

if (tabLogin) tabLogin.addEventListener("click", () => switchTab("login"));
if (tabSignup) tabSignup.addEventListener("click", () => switchTab("signup"));

if (fillDemoBtn) {
  fillDemoBtn.addEventListener("click", () => {
    switchTab("login");
    if (loginEmailInput) loginEmailInput.value = DEMO_ACCOUNT.email;
    if (loginPasswordInput) loginPasswordInput.value = DEMO_ACCOUNT.password;
    if (loginEmailInput) loginEmailInput.focus();
  });
}

// Open signup tab if URL has ?mode=signup
const params = new URLSearchParams(window.location.search);
if (params.get("mode") === "signup") {
  switchTab("signup");
}

if (panelLogin) {
  panelLogin.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(panelLogin);
    const email = String(formData.get("email") || "");
    const password = String(formData.get("password") || "");

    // Check server-side auth first (supports admin role & server-registered users)
    try {
      const serverRes = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (serverRes.ok) {
        const serverData = await serverRes.json();
        if (serverData.ok && serverData.user?.role === "admin") {
          window.location.href = "/admin";
          return;
        }
      }
    } catch {
      // Fall through to local patient login
    }

    const result = loginUser(email, password);
    if (!result.ok) {
      if (loginFeedback) {
        loginFeedback.textContent = result.error || "Unable to log in.";
        loginFeedback.className = "form-feedback is-error";
      }
      return;
    }

    window.location.href = "my-appointments.html";
  });
}

if (panelSignup) {
  panelSignup.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(panelSignup);
    const name = String(formData.get("name") || "");
    const email = String(formData.get("email") || "");
    const password = String(formData.get("password") || "");

    const result = signUpUser(email, password, name);
    if (!result.ok) {
      if (signupFeedback) {
        signupFeedback.textContent = result.error || "Unable to create account.";
        signupFeedback.className = "form-feedback is-error";
      }
      return;
    }

    // Best-effort sync to server users table (always role "patient")
    try {
      await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
    } catch {
      // Keep local sign-up working offline
    }

    window.location.href = "my-appointments.html";
  });
}
