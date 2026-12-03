// Aurum Ledger — expense tracker with online accounts (vanilla JS + Supabase)

// ---------- Constants ----------
const LOCAL_PROFILES_KEY = "aurum.profiles"; // accounts from the earlier, device-only version
const PENDING_KEY = "aurum.pending"; // demo entries waiting for an email confirmation
const IMPORT_DISMISS_KEY = "aurum.importLater";
const txKey = (id) => `aurum.tx.${id}`;

const BASE_CATEGORIES = {
  expense: ["Dining", "Travel", "Shopping", "Transport", "Housing", "Utilities", "Health", "Entertainment", "Education", "Other"],
  income: ["Salary", "Business", "Investments", "Gift", "Other"],
};

const SALUTATIONS = ["", "Mr.", "Mrs.", "Ms.", "Dr.", "Prof.", "Chief", "Hon.", "Sir", "Madam"];
const AVATARS = ["👑", "💎", "🦁", "🥂", "🌙", "⭐", "🛥️", "🏆", "🦅", "🌹"];
const CURRENCIES = { XAF: "FCFA", USD: "USD", EUR: "EUR", GBP: "GBP" };

const THEMES = {
  gold: { name: "Imperial Gold", main: "#d4af37", soft: "#e9cf7a", deep: "#9c7a1e" },
  rose: { name: "Rose Gold", main: "#d9a199", soft: "#f2d0ca", deep: "#9e665e" },
  platinum: { name: "Platinum", main: "#c3c8d1", soft: "#eef0f4", deep: "#858b96" },
  emerald: { name: "Emerald", main: "#4fb38a", soft: "#a2dfc5", deep: "#2a7556" },
  sapphire: { name: "Sapphire", main: "#6f92dc", soft: "#b8cbf2", deep: "#3d5ba0" },
  amethyst: { name: "Amethyst", main: "#a985d6", soft: "#d8c6f0", deep: "#6c4b98" },
};

const MODES = {
  dark: { name: "Midnight", hint: "Dark", bg: "#0b0b0e" },
  light: { name: "Ivory", hint: "Light", bg: "#f5f1e8" },
};

const EXTRA_COLORS = ["#7fc8a0", "#e28b7b", "#8fa6c9", "#b79bd1", "#c9a96e", "#f1e2b3", "#6b6458"];

// Smart auto-categorisation: keywords that suggest a category from the description
const KEYWORDS = {
  Dining: ["dinner", "lunch", "breakfast", "restaurant", "cafe", "coffee", "ritz", "bar", "wine", "food"],
  Travel: ["flight", "hotel", "resort", "airbnb", "villa", "trip", "yacht", "airline", "spa"],
  Shopping: ["gucci", "rolex", "dior", "watch", "bag", "clothes", "shoes", "jewel", "boutique", "mall"],
  Transport: ["uber", "taxi", "fuel", "petrol", "chauffeur", "parking", "car"],
  Housing: ["rent", "mortgage", "estate", "furniture", "maid", "housekeeping"],
  Utilities: ["electric", "water", "internet", "phone", "wifi", "bill"],
  Health: ["doctor", "pharmacy", "gym", "clinic", "hospital", "dentist"],
  Entertainment: ["concert", "cinema", "golf", "club", "netflix", "opera", "gala"],
  Education: ["tuition", "course", "book", "school", "class"],
  Salary: ["salary", "payroll", "wage"],
  Business: ["invoice", "client", "consulting", "sale"],
  Investments: ["dividend", "interest", "stock", "return"],
  Gift: ["gift", "present", "bonus"],
};

// Words that appear on almost every receipt, so they say nothing about the category
const RECEIPT_IGNORE = new Set(["bill", "sale", "return", "interest", "card", "phone", "bar", "water"]);

const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

const $ = (id) => document.getElementById(id);

// ---------- State ----------
let localProfiles = load(LOCAL_PROFILES_KEY, []);
let user = null; // the signed-in profile, or the demo profile
let transactions = [];
let demoReceipts = {}; // receipt images in demo mode, kept in memory only
let demoPrompted = false; // the save prompt is shown once per demo visit
let categoryTouched = false;

// Online database (Supabase). Without config.js values the app still runs in demo mode.
const CFG = window.AURUM_CONFIG || {};
const sb = CFG.supabaseUrl && CFG.supabaseKey && window.supabase
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey)
  : null;
const SITE_URL = location.origin + location.pathname;

// ---------- Storage helpers ----------
function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
// Demo mode: anyone can try the app; nothing is written to storage
function newDemoProfile() {
  return {
    id: "demo", demo: true, username: "demo", displayName: "Demo Member", salutation: "",
    avatar: "monogram", photo: null, theme: "gold", mode: "light", currency: "XAF",
    budget: 0, customCategories: [], motto: "", createdAt: new Date().toISOString(),
  };
}
const isDemo = () => !!user?.demo;

// ---------- Online storage ----------
const PROFILE_COLUMNS = {
  displayName: "display_name", salutation: "salutation", avatar: "avatar", photo: "photo", theme: "theme",
  mode: "mode", currency: "currency", budget: "budget", customCategories: "custom_categories", motto: "motto",
};
function fromProfileRow(r, email) {
  return {
    id: r.id, email, displayName: r.display_name || email.split("@")[0], salutation: r.salutation || "",
    avatar: r.avatar || "monogram", photo: r.photo || null, theme: r.theme || "gold", mode: r.mode || "light",
    currency: r.currency || "XAF", budget: Number(r.budget) || 0, customCategories: r.custom_categories || [],
    motto: r.motto || "", createdAt: r.created_at,
  };
}
function toProfileRow(changes) {
  const row = {};
  for (const [k, col] of Object.entries(PROFILE_COLUMNS)) if (k in changes) row[col] = changes[k];
  return row;
}
const fromTxRow = (r) => ({
  id: r.id, type: r.type, desc: r.description, amount: Number(r.amount), date: r.date, category: r.category,
  method: r.method, note: r.note, receiptPath: r.receipt_path || null, hasReceipt: !!r.receipt_path,
});
const toTxRow = (t) => ({
  id: t.id, type: t.type, description: t.desc.slice(0, 120), amount: t.amount, date: t.date,
  category: t.category.slice(0, 40), method: (t.method || "").slice(0, 30), note: (t.note || "").slice(0, 500),
  receipt_path: t.receiptPath || null,
});

// Saves one entry online; the receipt image (a JPEG data URL) goes to private storage first
async function cloudAddTx(tx, receiptDataUrl) {
  if (receiptDataUrl) {
    const path = `${user.id}/${tx.id}.jpg`;
    const blob = await (await fetch(receiptDataUrl)).blob();
    const { error } = await sb.storage.from("receipts").upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
    tx.receiptPath = path;
    tx.hasReceipt = true;
  }
  const { error } = await sb.from("transactions").insert(toTxRow(tx));
  if (error) throw error;
}

async function receiptSrc(tx) {
  if (isDemo()) return demoReceipts[tx.id] || null;
  if (!tx.receiptPath) return null;
  const { data, error } = await sb.storage.from("receipts").createSignedUrl(tx.receiptPath, 300);
  return error ? null : data.signedUrl;
}

function friendlyError(err) {
  const m = (err?.message || String(err || "")).toLowerCase();
  if (m.includes("invalid login")) return "Email or password is incorrect.";
  if (m.includes("already registered") || m.includes("already been registered")) return "An account with this email already exists. Please sign in instead.";
  if (m.includes("email not confirmed")) return "Please confirm your email first, using the link we sent you.";
  if (m.includes("rate limit") || m.includes("too many")) return "Too many attempts. Please wait a minute and try again.";
  if (m.includes("password") && m.includes("characters")) return "Password must be at least 6 characters.";
  if (m.includes("fetch") || m.includes("network")) return "No connection. Check your internet and try again.";
  return err?.message || "Something went wrong. Please try again.";
}

function setBusy(btn, busy, label) {
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.textContent = label;
  } else if (btn.dataset.label) {
    btn.textContent = btn.dataset.label;
  }
  btn.disabled = busy;
}

// Passwords are never stored as typed: only a salted SHA-256 hash is kept.
async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  if (window.crypto?.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 0x811c9dc5; // fallback for very old browsers
  for (const b of data) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return "fnv" + h.toString(16);
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Formatting ----------
function money(n) {
  const cur = user?.currency || "XAF";
  if (cur === "XAF") return `${Math.round(n).toLocaleString("fr-FR")} FCFA`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
}
// Local calendar date (toISOString would give the UTC date, a day off around midnight)
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const monthKey = (d) => d.slice(0, 7);
const monthLabel = (k) => new Date(k + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2400);
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// Darken a hex colour (amount 0–1) so accents stay readable on the light background
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(v * (1 - amount)).toString(16).padStart(2, "0");
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

// Signature colour (key) plus appearance (dark "Midnight" or light "Ivory")
function applyTheme(key, mode = user?.mode || "light") {
  const t = THEMES[key] || THEMES.gold;
  const light = mode === "light";
  const html = document.documentElement;
  const root = html.style;
  html.dataset.mode = light ? "light" : "dark";
  root.setProperty("--gold", t.main);
  root.setProperty("--gold-soft", t.soft);
  root.setProperty("--gold-deep", t.deep);
  root.setProperty("--accent-rgb", hexToRgb(light ? t.deep : t.main));
  root.setProperty("--accent-text", light ? shade(t.deep, 0.18) : t.main);
  root.setProperty("--accent-text-soft", light ? shade(t.deep, 0.1) : t.soft);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", (MODES[mode] || MODES.dark).bg);
}

function isLight() {
  return document.documentElement.dataset.mode === "light";
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function chartColors() {
  const t = THEMES[user?.theme] || THEMES.gold;
  return isLight() ? [t.deep, t.main, shade(t.deep, 0.35), ...EXTRA_COLORS] : [t.main, t.soft, t.deep, ...EXTRA_COLORS];
}

function renderModePicker(container, selected) {
  container.innerHTML = Object.entries(MODES)
    .map(
      ([k, m]) =>
        `<button type="button" class="swatch${k === selected ? " on" : ""}" data-value="${k}" title="${m.hint} mode">
          <span style="background:${m.bg}"></span>
          <em>${m.name} <small>· ${m.hint}</small></em>
        </button>`
    )
    .join("");
  container.dataset.value = selected;
}

// ---------- Quick theme switcher (top bar) ----------
function renderQuickTheme() {
  const mode = user.mode || "light";
  $("quickMode").innerHTML = Object.entries(MODES)
    .map(([k, m]) => `<button type="button" data-mode="${k}" class="${k === mode ? "on" : ""}" aria-pressed="${k === mode}">${m.name}</button>`)
    .join("");
  $("quickColor").innerHTML = Object.entries(THEMES)
    .map(
      ([k, t]) =>
        `<button type="button" data-theme="${k}" class="${k === user.theme ? "on" : ""}" title="${t.name}" aria-label="${t.name}" aria-pressed="${k === user.theme}">
          <span style="background:linear-gradient(135deg, ${t.soft}, ${t.main} 55%, ${t.deep})"></span>
        </button>`
    )
    .join("");
  $("quickName").textContent = `${(THEMES[user.theme] || THEMES.gold).name} · ${(MODES[mode] || MODES.light).name}`;
  $("popProfile").textContent = isDemo() ? "Sign in to save your settings" : "Profile & all settings";
}

function setLook(changes) {
  updateUser(changes);
  applyTheme(user.theme);
  renderQuickTheme();
  refreshProfileUI();
  render();
}

function closeThemeMenu() {
  $("themePop").hidden = true;
  $("themeBtn").setAttribute("aria-expanded", "false");
}

// How the app addresses the member, e.g. "Dr. Peter" or "Gordon"
function addressName(p) {
  if (p.demo) return "welcome";
  const parts = p.displayName.trim().split(/\s+/);
  return p.salutation ? `${p.salutation} ${parts[parts.length - 1]}` : parts[0];
}

// ---------- Pickers (emblem + colour) ----------
function fillSelect(sel, options, selected) {
  sel.innerHTML = options.map(([v, label]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join("");
  sel.value = selected;
}

// The avatar picker offers "upload your own photo" first, then the emblems.
// The chosen photo is kept on the container (container.photo) until the form is saved.
function renderAvatarPicker(container, selected, photo = null) {
  container.photo = photo;
  const photoTile = photo
    ? `<button type="button" class="pick photo${selected === "photo" ? " on" : ""}" data-value="photo" aria-label="Your photo"><img src="${photo}" alt="" /></button>`
    : "";
  container.innerHTML =
    photoTile +
    `<button type="button" class="pick upload" aria-label="${photo ? "Change photo" : "Upload your photo"}" title="${photo ? "Change photo" : "Upload your photo"}">
      <svg class="ic"><use href="#i-camera"/></svg><em>${photo ? "Change" : "Photo"}</em>
    </button>` +
    `<button type="button" class="pick mono-pick${selected === "monogram" ? " on" : ""}" data-value="monogram" aria-label="Monogram" title="Monogram"><span class="mono">${initials(container.dataset.name)}</span></button>` +
    AVATARS.map(
      (a) => `<button type="button" class="pick${a === selected ? " on" : ""}" data-value="${a}" aria-label="Emblem ${a}">${a}</button>`
    ).join("") +
    `<input type="file" accept="image/*" class="photo-input" hidden />`;
  container.dataset.value = selected;
}

// Centre-crop a picture to a small square so it stays light in browser storage
function squarePhoto(img, size = 256) {
  const side = Math.min(img.width, img.height);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  return c.toDataURL("image/jpeg", 0.82);
}

function wireAvatarPicker(container) {
  wirePicker(container);
  container.addEventListener("click", (e) => {
    if (e.target.closest(".pick.upload")) container.querySelector(".photo-input").click();
  });
  container.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("Please choose an image file");
    try {
      const img = await loadImage(await readFileAsDataURL(file));
      renderAvatarPicker(container, "photo", squarePhoto(img));
      toast("Photo added. Save to keep it");
    } catch {
      toast("That photo could not be opened. Try a JPG or PNG.");
    }
  });
}

// "Gordon Peter" → "GP"
function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "A";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// What goes inside an .avatar circle: the member's photo, monogram, or emblem
function avatarInner(p) {
  if (p.photo) return `<img src="${p.photo}" alt="" />`;
  if (p.avatar === "monogram") return `<span class="mono">${escapeHtml(initials(p.displayName))}</span>`;
  return escapeHtml(p.avatar);
}

// Keep the monogram tile in step with the name being typed
function syncMonogram(container, name) {
  container.dataset.name = name;
  const m = container.querySelector(".mono-pick .mono");
  if (m) m.textContent = initials(name);
}

// Read the avatar picker back into profile fields
function avatarFromPicker(container, fallbackEmoji) {
  const v = container.dataset.value;
  return v === "photo" && container.photo
    ? { photo: container.photo, avatar: fallbackEmoji }
    : { photo: null, avatar: v || fallbackEmoji };
}

function renderThemePicker(container, selected) {
  container.innerHTML = Object.entries(THEMES)
    .map(
      ([k, t]) =>
        `<button type="button" class="swatch${k === selected ? " on" : ""}" data-value="${k}" title="${t.name}">
          <span style="background:linear-gradient(135deg, ${t.soft}, ${t.main} 55%, ${t.deep})"></span>
          <em>${t.name}</em>
        </button>`
    )
    .join("");
  container.dataset.value = selected;
}

function wirePicker(container, onPick) {
  container.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-value]");
    if (!btn) return;
    container.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    container.dataset.value = btn.dataset.value;
    onPick?.(btn.dataset.value);
  });
}

// ---------- Auth screens ----------
// reason: "create" opens the sign-up form, anything else the sign-in form
function showAuth(reason = "signin") {
  closeMenu();
  $("app").hidden = true;
  $("auth").hidden = false;
  applyTheme(user?.theme || "gold", user?.mode || "light"); // keep the look chosen in the demo
  const waiting = isDemo() ? transactions.length : 0;
  $("saveNote").hidden = !waiting;
  $("saveNoteTitle").textContent = waiting === 1 ? "Your entry is ready to save" : `Your ${waiting} entries are ready to save`;
  $("backToDemo").hidden = !isDemo();
  $("authNotice").hidden = true;
  if (reason === "create") showCreate();
  else showSignIn();
  window.scrollTo(0, 0);
}

function showSignIn() {
  $("createForm").hidden = true;
  $("signInView").hidden = false;
  $("loginError").textContent = "";
  $("loginPassword").value = "";
  if (!sb) $("loginError").textContent = "Online accounts are not set up yet. You can keep using the demo.";
  $("loginEmail").focus();
}

function showCreate() {
  $("signInView").hidden = true;
  $("createForm").hidden = false;
  $("createForm").reset();
  $("createError").textContent = sb ? "" : "Online accounts are not set up yet. You can keep using the demo.";
  fillSelect($("cSalutation"), SALUTATIONS.map((s) => [s, s || "None"]), "");
  $("cName").focus();
}

function showAuthNotice(html) {
  $("authNotice").innerHTML = html;
  $("authNotice").hidden = false;
}

// Demo entries (and their receipts) that should move into the account being opened
function demoCarry() {
  const fromDemo = isDemo() ? transactions.map((tx) => ({ tx: { ...tx }, receipt: demoReceipts[tx.id] || null })) : [];
  return [...load(PENDING_KEY, []), ...fromDemo];
}
function stashPending(carry) {
  if (!carry.length) return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(carry));
  } catch {
    // Receipt images can be too big for browser storage; keep the entries without them
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(carry.map((c) => ({ tx: { ...c.tx, hasReceipt: false }, receipt: null })))); } catch {}
  }
}

async function handleCreate(e) {
  e.preventDefault();
  if (!sb) return;
  const err = (m) => ($("createError").textContent = m);
  const displayName = $("cName").value.trim().replace(/\s+/g, " ");
  const email = $("cEmail").value.trim().toLowerCase();
  const pw = $("cPassword").value;

  if (displayName.length < 2) return err("Please enter your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("Please enter a valid email address.");
  if (pw.length < 6) return err("Password must be at least 6 characters.");
  if (pw !== $("cConfirm").value) return err("Passwords do not match.");
  err("");

  const carry = demoCarry();
  const look = isDemo() ? user : null;
  const btn = $("createBtn");
  setBusy(btn, true, "Creating your account…");
  try {
    const { data, error } = await sb.auth.signUp({
      email,
      password: pw,
      options: {
        emailRedirectTo: SITE_URL,
        // Name and the look chosen in the demo; the database turns these into the profile
        data: {
          display_name: displayName,
          salutation: $("cSalutation").value,
          theme: look?.theme || "gold",
          mode: look?.mode || "light",
          currency: look?.currency || "XAF",
          budget: String(look?.budget || 0),
        },
      },
    });
    if (error) throw error;
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error("already registered");
    }
    if (!data.session) {
      // Email confirmation is switched on: keep the demo entries until they sign in
      stashPending(carry);
      showSignIn();
      $("loginEmail").value = email;
      showAuthNotice(`<strong>Check your inbox.</strong> We sent a confirmation link to ${escapeHtml(email)}. Open it, then sign in here.`);
      return;
    }
    const saved = await openAccount(data.user, carry);
    toast(saved ? `Welcome, ${addressName(user)}. ${savedMsg(saved)}` : `Welcome to Aurum, ${addressName(user)}`);
  } catch (ex) {
    err(friendlyError(ex));
  } finally {
    setBusy(btn, false);
  }
}

async function handleLogin(e) {
  e.preventDefault();
  if (!sb) return;
  const email = $("loginEmail").value.trim().toLowerCase();
  const pw = $("loginPassword").value;
  const carry = demoCarry();
  const btn = $("loginBtn");
  $("loginError").textContent = "";
  setBusy(btn, true, "Signing in…");
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error) throw error;
    const saved = await openAccount(data.user, carry);
    toast(saved ? `Welcome back, ${addressName(user)}. ${savedMsg(saved)}` : `Welcome back, ${addressName(user)}`);
  } catch (ex) {
    $("loginError").textContent = friendlyError(ex);
    $("loginPassword").select();
  } finally {
    setBusy(btn, false);
  }
}

async function handleForgot() {
  if (!sb) return;
  const email = $("loginEmail").value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    $("loginError").textContent = "Type your email address above first, then tap “Forgot your password?”.";
    $("loginEmail").focus();
    return;
  }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: SITE_URL });
  if (error) return ($("loginError").textContent = friendlyError(error));
  $("loginError").textContent = "";
  showAuthNotice(`<strong>Check your inbox.</strong> If an account exists for ${escapeHtml(email)}, we sent a link to choose a new password.`);
}

const savedMsg = (n) => (n === 1 ? "Your entry has been saved." : `Your ${n} entries have been saved.`);

// Loads the profile and entries of a signed-in account, then opens the app.
// Entries carried over from the demo are saved into the account; returns how many.
async function openAccount(authUser, carry = []) {
  const [p, t] = await Promise.all([
    sb.from("profiles").select("*").eq("id", authUser.id).maybeSingle(),
    sb.from("transactions").select("*").order("date", { ascending: true }).order("created_at", { ascending: true }),
  ]);
  if (p.error) throw p.error;
  if (t.error) throw t.error;
  if (!p.data) throw new Error("Your profile could not be found. Please contact support.");

  user = fromProfileRow(p.data, authUser.email);
  transactions = t.data.map(fromTxRow);
  demoReceipts = {};
  localStorage.removeItem(PENDING_KEY);

  let saved = 0;
  for (const { tx, receipt } of carry) {
    const copy = { ...tx, receiptPath: null, hasReceipt: false };
    try {
      await cloudAddTx(copy, receipt);
      transactions.push(copy);
      saved++;
    } catch {
      // keep going; whatever failed is reported below
    }
  }
  if (saved < carry.length) toast(`${carry.length - saved} demo entries could not be saved. Please add them again.`);
  showApp();
  return saved;
}

// Opens the app without an account: Demo mode
function enterDemo() {
  user = newDemoProfile();
  transactions = [];
  demoReceipts = {};
  demoPrompted = false;
  showApp();
}

function showApp() {
  $("auth").hidden = true;
  $("app").hidden = false;
  applyTheme(user.theme);
  $("txForm").reset();
  $("date").value = today();
  $("note").value = "";
  $("search").value = "";
  $("filterMonth").value = "";
  $("filterCategory").value = "";
  clearScan();
  fillCategories();
  refreshProfileUI();
  render();
  refreshImportBar();
  window.scrollTo(0, 0);
}

async function signOut() {
  closeMenu();
  if (sb && !isDemo()) await sb.auth.signOut();
  enterDemo();
}

// ---------- Entries saved by the earlier, device-only version ----------
function importableProfiles() {
  return localProfiles.filter((p) => load(txKey(p.id), []).length);
}
function refreshImportBar() {
  const show = !isDemo() && importableProfiles().length > 0 && !sessionStorage.getItem(IMPORT_DISMISS_KEY);
  $("importBar").hidden = !show;
}
function openImport() {
  const list = importableProfiles();
  fillSelect($("impProfile"), list.map((p) => [p.id, `${p.displayName} (@${p.username}), ${load(txKey(p.id), []).length} entries`]), list[0]?.id);
  $("impPw").value = "";
  $("importError").textContent = "";
  $("importDialog").showModal();
}
async function runImport(e) {
  e.preventDefault();
  const p = localProfiles.find((x) => x.id === $("impProfile").value);
  if (!p) return;
  if ((await hashPassword($("impPw").value, p.salt)) !== p.passHash) {
    $("importError").textContent = "That password does not match this profile.";
    return;
  }
  const btn = $("importBtn");
  setBusy(btn, true, "Importing…");
  const old = load(txKey(p.id), []);
  let done = 0;
  for (const t of old) {
    const copy = { ...t, id: newId(), receiptPath: null, hasReceipt: false };
    try {
      await cloudAddTx(copy, t.hasReceipt ? localStorage.getItem(receiptKey(t.id)) : null);
      transactions.push(copy);
      done++;
    } catch {}
  }
  setBusy(btn, false);
  if (done === old.length) {
    old.forEach((t) => localStorage.removeItem(receiptKey(t.id)));
    localStorage.removeItem(txKey(p.id));
    localProfiles = localProfiles.filter((x) => x.id !== p.id);
    localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(localProfiles));
    $("importDialog").close();
    toast(`${done} entries imported into your account`);
  } else {
    $("importError").textContent = `${done} of ${old.length} entries were imported. Check your connection and try again.`;
  }
  render();
  refreshImportBar();
}

// After the link in a password-reset email
function openReset() {
  $("resetPw").value = $("resetConfirm").value = "";
  $("resetError").textContent = "";
  $("resetDialog").showModal();
}
async function saveReset(e) {
  e.preventDefault();
  const pw = $("resetPw").value;
  if (pw.length < 6) return ($("resetError").textContent = "Password must be at least 6 characters.");
  if (pw !== $("resetConfirm").value) return ($("resetError").textContent = "Passwords do not match.");
  const { error } = await sb.auth.updateUser({ password: pw });
  if (error) return ($("resetError").textContent = friendlyError(error));
  $("resetDialog").close();
  toast("Your new password is saved");
}

// ---------- Personal header & greeting ----------
// A stable four-digit "member number" derived from the profile id
function memberNumber(id) {
  let h = 7;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return String(h % 10000).padStart(4, "0");
}

function refreshProfileUI() {
  const demo = isDemo();
  $("demoBar").hidden = !demo;
  $("userAvatar").innerHTML = demo ? `<svg class="ic"><use href="#i-user"/></svg>` : avatarInner(user);
  $("userName").textContent = demo ? "Sign in" : user.displayName;

  const now = new Date();
  const h = now.getHours();
  const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  $("todayLine").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("greeting").innerHTML = `${part}, <em>${escapeHtml(addressName(user))}</em>.`;

  const created = new Date(user.createdAt);
  const since = created.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  $("memberLine").textContent = user.motto
    ? `“${user.motto}”`
    : `${THEMES[user.theme]?.name || "Imperial Gold"} member since ${since}`;

  $("cardName").textContent = [user.salutation, user.displayName].filter(Boolean).join(" ");
  $("cardSince").textContent = `${String(created.getMonth() + 1).padStart(2, "0")}/${String(created.getFullYear()).slice(2)}`;
  $("cardNo").textContent = `•••• ${memberNumber(user.id)}`;
  $("cardTier").textContent = THEMES[user.theme]?.name || "Private Client";

  const first = user.displayName.split(" ")[0];
  $("ledgerTitle").textContent = `${first}'s Ledger`;

  if (demo) {
    $("greeting").innerHTML = `${part}, <em>welcome</em>.`;
    $("memberLine").textContent = "You are exploring Aurum in demo mode.";
    $("cardName").textContent = "Demo Member";
    $("cardNo").textContent = "•••• 0000";
    $("cardTier").textContent = "Demo";
    $("ledgerTitle").textContent = "Demo Ledger";
  }

  fillSelect($("currency"), Object.entries(CURRENCIES), user.currency);
  $("budgetInput").value = user.budget || "";
}

// Applies profile changes at once and saves them online in the background
function updateUser(changes) {
  Object.assign(user, changes);
  if (isDemo() || !sb) return Promise.resolve(true);
  return sb.from("profiles").update(toProfileRow(changes)).eq("id", user.id).then(({ error }) => {
    if (error) toast("Could not save your settings online. Check your connection.");
    return !error;
  });
}

// ---------- Settings ----------
function openSettings() {
  closeMenu();
  if (isDemo()) return showAuth("signin");
  fillSelect($("sSalutation"), SALUTATIONS.map((s) => [s, s || "None"]), user.salutation);
  $("sName").value = user.displayName;
  $("sAvatar").dataset.name = user.displayName;
  renderAvatarPicker($("sAvatar"), user.photo ? "photo" : user.avatar, user.photo || null);
  renderThemePicker($("sTheme"), user.theme);
  renderModePicker($("sMode"), user.mode || "light");
  fillSelect($("sCurrency"), Object.entries(CURRENCIES), user.currency);
  $("sBudget").value = user.budget || "";
  $("sCategories").value = user.customCategories.join(", ");
  $("sMotto").value = user.motto || "";
  $("sCurrentPw").value = $("sNewPw").value = $("deletePw").value = "";
  $("settingsError").textContent = "";
  document.querySelectorAll("#settings details").forEach((d) => (d.open = false));
  $("settings").showModal();
}

function closeSettings() {
  applyTheme(user.theme); // undo any colour preview
  $("settings").close();
}

async function saveSettings(e) {
  e.preventDefault();
  const err = (m) => ($("settingsError").textContent = m);
  const displayName = $("sName").value.trim().replace(/\s+/g, " ");
  if (displayName.length < 2) return err("Please enter your full name.");

  const changes = {
    displayName,
    salutation: $("sSalutation").value,
    ...avatarFromPicker($("sAvatar"), user.avatar),
    theme: $("sTheme").dataset.value,
    mode: $("sMode").dataset.value,
    currency: $("sCurrency").value,
    budget: Math.max(0, parseFloat($("sBudget").value) || 0),
    customCategories: [...new Set($("sCategories").value.split(",").map((c) => c.trim()).filter(Boolean))].slice(0, 12),
    motto: $("sMotto").value.trim(),
  };

  const newPw = $("sNewPw").value;
  if (newPw) {
    if (newPw.length < 6) return err("New password must be at least 6 characters.");
    const check = await sb.auth.signInWithPassword({ email: user.email, password: $("sCurrentPw").value });
    if (check.error) return err("Current password is incorrect.");
    const { error } = await sb.auth.updateUser({ password: newPw });
    if (error) return err(friendlyError(error));
  }

  if (!(await updateUser(changes))) return err("Could not save online. Check your connection and try again.");
  $("settings").close();
  applyTheme(user.theme);
  renderQuickTheme();
  fillCategories();
  refreshProfileUI();
  render();
  toast(newPw ? "Profile and password updated" : "Profile updated");
}

async function deleteProfile() {
  const pw = $("deletePw").value;
  const check = await sb.auth.signInWithPassword({ email: user.email, password: pw });
  if (check.error) {
    $("settingsError").textContent = "Enter your correct password to delete your account.";
    return;
  }
  if (!confirm(`Delete ${user.displayName}'s account and all ${transactions.length} entries? This cannot be undone.`)) return;
  const paths = transactions.map((t) => t.receiptPath).filter(Boolean);
  if (paths.length) await sb.storage.from("receipts").remove(paths);
  const { error } = await sb.rpc("delete_my_account");
  if (error) {
    $("settingsError").textContent = friendlyError(error);
    return;
  }
  $("settings").close();
  await sb.auth.signOut({ scope: "local" });
  enterDemo();
  toast("Your account has been deleted");
}

// ---------- User menu ----------
function closeMenu() {
  closeThemeMenu();
  $("userMenu").hidden = true;
  $("userBtn").setAttribute("aria-expanded", "false");
}

// ---------- Receipt scanning ----------
// Text is read in the browser with Tesseract.js (OCR); the image never leaves the device.
let scanned = null; // { thumb, text } for the receipt waiting to be saved with the next entry
let ocrWorker = null;
let ocrProgress = () => {};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Could not load the receipt reader"));
    document.head.appendChild(s);
  });
}

async function getOcrWorker() {
  if (ocrWorker) return ocrWorker;
  if (!window.Tesseract) await loadScript(TESSERACT_URL);
  ocrWorker = await Tesseract.createWorker("eng", 1, { logger: (m) => ocrProgress(m) });
  return ocrWorker;
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That image could not be opened"));
    img.src = src;
  });
}

// Resize an image onto a canvas; for OCR it is also turned grey with stronger contrast
function imageToCanvas(img, maxSide, forOcr = false) {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (forOcr) {
    const d = ctx.getImageData(0, 0, c.width, c.height);
    const px = d.data;
    for (let i = 0; i < px.length; i += 4) {
      const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      const v = Math.max(0, Math.min(255, (g - 128) * 1.4 + 128));
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    ctx.putImageData(d, 0, 0);
  }
  return c;
}

function setScanState(state) {
  $("scanIdle").hidden = state !== "idle";
  $("scanBusy").hidden = state !== "busy";
  $("scanDone").hidden = state !== "done";
  $("scanZone").classList.toggle("active", state !== "idle");
}

function clearScan() {
  scanned = null;
  setScanState("idle");
  $("scanCamera").value = $("scanUpload").value = "";
  document.querySelectorAll(".from-scan").forEach((el) => el.classList.remove("from-scan"));
}

async function handleReceiptFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) return toast("Please choose an image of your receipt");

  let img;
  try {
    img = await loadImage(await readFileAsDataURL(file));
  } catch {
    return toast("That image could not be opened. Try a JPG or PNG photo.");
  }
  const thumb = imageToCanvas(img, 900).toDataURL("image/jpeg", 0.72);
  $("scanBusyThumb").src = thumb;
  $("scanStatus").textContent = "Preparing the receipt reader…";
  $("scanProgress").style.width = "4%";
  setScanState("busy");

  ocrProgress = (m) => {
    if (m.status === "recognizing text") {
      $("scanStatus").textContent = `Reading your receipt… ${Math.round(m.progress * 100)}%`;
      $("scanProgress").style.width = `${10 + m.progress * 90}%`;
    } else if (m.status && m.progress != null) {
      $("scanStatus").textContent = "Preparing the receipt reader (first time only)…";
      $("scanProgress").style.width = `${4 + m.progress * 6}%`;
    }
  };

  try {
    const worker = await getOcrWorker();
    const { data } = await worker.recognize(imageToCanvas(img, 2000, true));
    applyScan(data.text || "", thumb);
  } catch (e) {
    console.error(e);
    setScanState("idle");
    toast("Couldn't read the receipt. Check your internet connection (needed the first time) and try again.");
  }
}

// --- Turning receipt text into entry details ---
const MONTHS = { jan: 1, janv: 1, feb: 2, fev: 2, fév: 2, févr: 2, mar: 3, mars: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7, aug: 8, aou: 8, aoû: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12, déc: 12 };
const DATE_NUMERIC = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/g;
const TIME_RE = /\b\d{1,2}[:h]\d{2}(?::\d{2})?\b/gi;
const TOTAL_RE = /grand\s*total|\btotal\b|amount\s*(due|paid)|net\s*[àa]\s*payer|[àa]\s*payer|montant|balance\s*due|to\s*pay/i;
const NOT_TOTAL_RE = /sub\s*-?\s*total|sous[\s-]*total|\btax|\btva\b|\bvat\b|change|monnaie|rendu|tendered|discount|remise|\bqty\b|quantit|items?\b|articles?\b|saving/i;
const NOT_AMOUNT_LINE = /tel|phone|t[ée]l[ée]phone|\bfax\b|n[°o]\s*(contribuable|rc|niu)|\bniu\b|invoice\s*(no|#)|facture\s*n|receipt\s*(no|#)|order\s*(no|#)|ticket\s*n|card\s*(no|#|\*)|\*{3,}|x{4,}|cash|esp[eè]ces|change|monnaie|rendu/i;

function makeDate(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  if (m > 12 && d <= 12) [m, d] = [d, m]; // month-first date such as 11/25/2026
  const dt = new Date(Date.UTC(y, m - 1, d));
  const thisYear = new Date().getFullYear();
  if (m < 1 || m > 12 || dt.getUTCDate() !== d || y < 2000 || y > thisYear + 1) return null;
  return dt.toISOString().slice(0, 10);
}

function findDate(text) {
  for (const m of text.matchAll(DATE_NUMERIC)) {
    const iso = m[1] ? makeDate(m[1], m[2], m[3]) : makeDate(m[6], m[5], m[4]); // day-first by default
    if (iso) return iso;
  }
  const lower = text.toLowerCase();
  // [ \t] rather than \s so a date is never stitched together across two lines
  for (const m of lower.matchAll(/\b(\d{1,2})(?:st|nd|rd|th|er)?[ \t]+([a-zéû]{3,5})\.?,?[ \t]+(\d{2,4})\b/g)) {
    const iso = MONTHS[m[2]] && makeDate(m[3], MONTHS[m[2]], m[1]);
    if (iso) return iso;
  }
  for (const m of lower.matchAll(/\b([a-zéû]{3,5})\.?[ \t]+(\d{1,2})(?:st|nd|rd|th)?,?[ \t]+(\d{4})\b/g)) {
    const iso = MONTHS[m[1]] && makeDate(m[3], MONTHS[m[1]], m[2]);
    if (iso) return iso;
  }
  return null;
}

// "12 500" / "12.500" / "1,234.56" / "45,00" → number
function parseAmountToken(tok) {
  const s = tok.replace(/\s/g, "");
  const lastSep = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (lastSep === -1) return parseFloat(s);
  const decimals = s.length - lastSep - 1;
  if (decimals === 1 || decimals === 2) return parseFloat(s.slice(0, lastSep).replace(/[.,]/g, "") + "." + s.slice(lastSep + 1));
  return parseFloat(s.replace(/[.,]/g, ""));
}

function amountsIn(line) {
  const clean = line.replace(DATE_NUMERIC, " ").replace(TIME_RE, " ").replace(/[oO](?=\d)|(?<=\d)[oO]/g, "0");
  const toks = clean.match(/\d{1,3}(?:[ .,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g) || [];
  return toks.map(parseAmountToken).filter((n) => isFinite(n) && n > 0 && n < 1e9);
}

function findTotal(lines) {
  const totals = [];
  lines.forEach((line, i) => {
    if (!TOTAL_RE.test(line) || NOT_TOTAL_RE.test(line)) return;
    // The figure is sometimes read onto the next line
    const nums = amountsIn(line).length ? amountsIn(line) : amountsIn(lines[i + 1] || "");
    totals.push(...nums);
  });
  if (totals.length) return Math.max(...totals);
  // No "total" line found: fall back to the largest sensible figure
  const all = lines.filter((l) => !NOT_AMOUNT_LINE.test(l)).flatMap(amountsIn).filter((n) => n < 1e8);
  return all.length ? Math.max(...all) : null;
}

function findMerchant(lines) {
  const SKIP = /receipt|re[çc]u|invoice|facture|ticket|welcome|bienvenue|merci|thank|\btel\b|phone|www\.|http|@|date|caisse|cashier|caissier|vendeur|order|n[°o]\s|b\.?p\.?\s*\d|street|avenue|rue\b|boulevard|road/i;
  for (const line of lines.slice(0, 8)) {
    const letters = (line.match(/\p{L}/gu) || []).length;
    if (letters < 3 || letters / line.replace(/\s/g, "").length < 0.6 || SKIP.test(line)) continue;
    let name = line.replace(/[^\p{L}\p{N}&'’ .-]/gu, " ").replace(/\s+/g, " ").trim();
    if (name === name.toUpperCase()) name = name.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    return name.slice(0, 40);
  }
  return null;
}

function findMethod(text) {
  if (/mobile\s*money|\bmomo\b|orange\s*money|\bmtn\b|om\s*pay/i.test(text)) return "Mobile Money";
  if (/\bvisa\b|master\s*card|\bcarte\b|\bcard\b|\bcb\b|debit|credit|contactless|sans\s*contact/i.test(text)) return "Card";
  if (/virement|bank\s*transfer|\btransfer\b/i.test(text)) return "Bank Transfer";
  if (/\bcash\b|esp[eè]ces/i.test(text)) return "Cash";
  return null;
}

function findCurrency(text) {
  if (/fcfa|\bxaf\b|\bcfa\b|f\s*cfa/i.test(text)) return "XAF";
  if (/€|\beur\b|euros?\b/i.test(text)) return "EUR";
  if (/£|\bgbp\b/i.test(text)) return "GBP";
  if (/\$|\busd\b/i.test(text)) return "USD";
  return null;
}

function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return {
    merchant: findMerchant(lines),
    amount: findTotal(lines),
    date: findDate(text),
    method: findMethod(text),
    currency: findCurrency(text),
  };
}

function markFilled(el) {
  el.classList.add("from-scan");
}

function applyScan(text, thumb) {
  const r = parseReceipt(text);
  scanned = { thumb, text };

  // Receipts are expenses
  $("typeExpense").checked = true;
  fillCategories();
  document.querySelectorAll(".from-scan").forEach((el) => el.classList.remove("from-scan"));

  if (r.merchant) { $("desc").value = r.merchant; markFilled($("desc")); }
  if (r.amount) { $("amount").value = r.amount; markFilled($("amount")); }
  if (r.date) { $("date").value = r.date; markFilled($("date")); }
  if (r.method) { $("method").value = r.method; markFilled($("method")); }
  const cat = guessCategory(r.merchant || "") || guessCategory(text, true);
  if (cat) {
    $("category").value = cat;
    markFilled($("category"));
    $("autoHint").textContent = "· from receipt";
  }

  const row = (label, value) =>
    `<li class="${value ? "ok" : "miss"}"><span>${label}</span><strong>${value ? escapeHtml(value) : "not found, please fill in"}</strong></li>`;
  const dateText = r.date ? new Date(r.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null;
  let currencyNote = "";
  if (r.currency && r.amount && r.currency !== user.currency) {
    currencyNote = `<li class="warn"><span>Note</span><strong>Receipt looks like ${CURRENCIES[r.currency]}, your ledger uses ${CURRENCIES[user.currency]}. Convert the amount if needed.</strong></li>`;
  }
  $("scanFound").innerHTML =
    row("Shop", r.merchant) +
    row("Total", r.amount ? money(r.amount) : null) +
    row("Date", dateText) +
    row("Payment", r.method) +
    row("Category", cat) +
    currencyNote;
  const found = [r.merchant, r.amount, r.date].filter(Boolean).length;
  $("scanTitle").textContent =
    found === 3 ? "Receipt read. Please check the details below" : found ? "Partly read. Please complete the missing details" : "We couldn't read much. Try a sharper, well-lit photo";
  $("scanText").textContent = text.trim() || "(no text found)";
  $("scanThumb").src = thumb;
  setScanState("done");
  $("formError").textContent = "";
  toast(found ? "Receipt scanned, please review and add" : "Receipt is hard to read");
}

function openReceipt(src, title) {
  $("rvImg").src = src;
  $("rvTitle").textContent = title || "Receipt";
  $("receiptView").showModal();
}

const receiptKey = (txId) => `aurum.rc.${txId}`;

// ---------- Entry form ----------
const currentType = () => document.querySelector('input[name="type"]:checked').value;

function categoriesFor(type) {
  if (type === "income") return BASE_CATEGORIES.income;
  const base = BASE_CATEGORIES.expense.filter((c) => c !== "Other");
  return [...new Set([...base, ...(user?.customCategories || []), "Other"])];
}

function fillCategories() {
  $("category").innerHTML = categoriesFor(currentType()).map((c) => `<option>${escapeHtml(c)}</option>`).join("");
  categoryTouched = false;
  $("autoHint").textContent = "";
}

// Guess a category from text. `wholeWords` is used for full receipt text, where
// loose matching would misfire (e.g. "car" inside "card").
function guessCategory(rawText, wholeWords = false) {
  const text = rawText.toLowerCase();
  const options = categoriesFor(currentType());
  const has = (k) => (wholeWords ? new RegExp(`\\b${k}s?\\b`).test(text) : text.includes(k));
  // The member's own categories win first, matched on their name ("Golf Club" ← "golf club fees")
  const custom = currentType() === "expense" ? user?.customCategories || [] : [];
  return (
    custom.find((cat) => text.includes(cat.toLowerCase())) ||
    options.find((cat) => (KEYWORDS[cat] || []).some((k) => !(wholeWords && RECEIPT_IGNORE.has(k)) && has(k))) ||
    null
  );
}

function suggestCategory() {
  if (categoryTouched) return;
  const match = guessCategory($("desc").value);
  if (match) {
    $("category").value = match;
    $("autoHint").textContent = "· auto";
  } else {
    $("autoHint").textContent = "";
  }
}

async function addTransaction(e) {
  e.preventDefault();
  const desc = $("desc").value.trim();
  const amount = parseFloat($("amount").value);
  const date = $("date").value;
  const err = (m) => ($("formError").textContent = m);

  if (!desc) return err("Please add a description.");
  if (!(amount > 0)) return err("Amount must be greater than zero.");
  if (!date) return err("Please choose a date.");
  err("");

  const tx = {
    id: newId(),
    type: currentType(),
    desc,
    amount,
    date,
    category: $("category").value,
    method: $("method").value,
    note: $("note").value.trim(),
  };

  if (isDemo()) {
    if (scanned) {
      demoReceipts[tx.id] = scanned.thumb;
      tx.hasReceipt = true;
    }
  } else {
    const btn = $("txForm").querySelector('button[type="submit"]');
    setBusy(btn, true, "Saving…");
    try {
      await cloudAddTx(tx, scanned?.thumb);
    } catch (ex) {
      err(`Not saved: ${friendlyError(ex)}`);
      return;
    } finally {
      setBusy(btn, false);
    }
  }
  const receiptMsg = tx.hasReceipt ? " with its receipt" : "";
  transactions.push(tx);

  $("desc").value = "";
  $("amount").value = "";
  $("note").value = "";
  categoryTouched = false;
  $("autoHint").textContent = "";
  clearScan();
  render();

  // In the demo, saving is the moment to sign in or register so the entry is kept safe
  if (isDemo()) {
    if (!demoPrompted) {
      demoPrompted = true;
      showAuth("create");
    } else {
      toast("Added to the demo only. Sign in to keep it.");
    }
    return;
  }
  toast(`Entry added to your ledger${receiptMsg}`);
}

async function deleteTransaction(id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return;
  if (isDemo()) {
    delete demoReceipts[id];
  } else {
    const { error } = await sb.from("transactions").delete().eq("id", id);
    if (error) return toast("Could not remove the entry. Check your connection.");
    if (tx.receiptPath) sb.storage.from("receipts").remove([tx.receiptPath]);
  }
  transactions = transactions.filter((t) => t.id !== id);
  render();
  toast("Entry removed");
}

// ---------- Rendering ----------
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Figures glide to their new value rather than jumping
function setMoney(el, value) {
  const from = el._v ?? 0;
  el._v = value;
  cancelAnimationFrame(el._raf);
  if (reduceMotion || from === value || document.hidden) {
    el.innerHTML = moneyHTML(value);
    return;
  }
  const t0 = performance.now();
  const dur = 900;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    el.innerHTML = moneyHTML(from + (value - from) * (1 - Math.pow(1 - p, 3)));
    if (p < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

// Headline figures: the FCFA unit is set small beside the number, like a private-bank statement
function moneyHTML(n) {
  const text = money(n);
  return text.endsWith(" FCFA") ? `${escapeHtml(text.slice(0, -5))}<span class="cur">FCFA</span>` : escapeHtml(text);
}

function compact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "k";
  return String(Math.round(n));
}

// Six-month cash flow: income vs expenses per month
function renderFlow() {
  const canvas = $("flowChart");
  const w = canvas.parentElement.clientWidth;
  const h = canvas.parentElement.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const t = THEMES[user.theme] || THEMES.gold;
  const light = isLight();
  const rgb = hexToRgb(light ? t.deep : t.main);
  const barTop = light ? t.main : t.soft;
  const labelNow = light ? shade(t.deep, 0.18) : t.soft;
  const grid = cssVar("--chart-grid"), grid2 = cssVar("--chart-grid-2"), labelColor = cssVar("--chart-label");
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString("en-GB", { month: "short" }), inc: 0, exp: 0 });
  }
  const byKey = Object.fromEntries(months.map((m) => [m.key, m]));
  transactions.forEach((tx) => {
    const m = byKey[monthKey(tx.date)];
    if (m) m[tx.type === "income" ? "inc" : "exp"] += tx.amount;
  });

  const rawMax = Math.max(0, ...months.flatMap((m) => [m.inc, m.exp]));
  const mag = Math.pow(10, Math.floor(Math.log10(rawMax || 1)));
  const max = Math.ceil((rawMax || 1) / mag / 2) * 2 * mag || 1;
  const left = 46, right = 4, top = 8, bottom = 30;
  const ch = h - top - bottom;
  const cw = w - left - right;

  ctx.font = "11px Inter, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const y = top + ch - (ch * i) / 4;
    ctx.strokeStyle = i === 0 ? grid : grid2;
    ctx.setLineDash(i === 0 ? [] : [2, 4]);
    ctx.beginPath();
    ctx.moveTo(left, y + 0.5);
    ctx.lineTo(w - right, y + 0.5);
    ctx.stroke();
    ctx.fillStyle = labelColor;
    ctx.textAlign = "right";
    ctx.fillText(compact((max * i) / 4), left - 10, y);
  }
  ctx.setLineDash([]);

  const gw = cw / months.length;
  const bw = Math.max(6, Math.min(20, gw * 0.24));
  const bar = (x, val, fill, stroke) => {
    const bh = Math.max(val > 0 ? 2 : 0, (val / max) * ch);
    if (!bh) return;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, top + ch - bh, bw, bh, [5, 5, 1, 1]);
    else ctx.rect(x, top + ch - bh, bw, bh);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  };

  months.forEach((m, i) => {
    const cx = left + gw * i + gw / 2;
    bar(cx - bw - 3, m.inc, `rgba(${rgb}, 0.22)`, `rgba(${rgb}, 0.6)`);
    const g = ctx.createLinearGradient(0, top, 0, top + ch);
    g.addColorStop(0, barTop);
    g.addColorStop(1, t.deep);
    bar(cx + 3, m.exp, g);
    ctx.fillStyle = i === months.length - 1 ? labelNow : labelColor;
    ctx.textAlign = "center";
    ctx.fillText(m.label, cx, h - bottom / 2 + 2);
  });

  if (!rawMax) {
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "italic 17px 'Cormorant Garamond', serif";
    ctx.textAlign = "center";
    ctx.fillText("Your cash flow will appear here as you add entries.", left + cw / 2, top + ch / 2);
  }
}

function renderSummary() {
  const sum = (list) => list.reduce((s, t) => s + t.amount, 0);
  const income = sum(transactions.filter((t) => t.type === "income"));
  const expense = sum(transactions.filter((t) => t.type === "expense"));
  const thisMonth = monthKey(today());
  const monthSpent = sum(transactions.filter((t) => t.type === "expense" && monthKey(t.date) === thisMonth));

  setMoney($("balance"), income - expense);
  setMoney($("income"), income);
  setMoney($("expense"), expense);
  setMoney($("monthSpent"), monthSpent);
  const day = new Date().getDate();
  setMoney($("dailyAvg"), monthSpent / day);
  $("dailyAvgSub").textContent = `Across ${day} day${day === 1 ? "" : "s"} this month`;

  const fill = $("budgetFill");
  if (user.budget > 0) {
    const pct = (monthSpent / user.budget) * 100;
    fill.style.width = Math.min(pct, 100) + "%";
    fill.classList.toggle("over", pct > 100);
    $("budgetText").textContent =
      pct > 100
        ? `${money(monthSpent - user.budget)} over your ${money(user.budget)} budget`
        : `${Math.round(pct)}% of ${money(user.budget)} budget`;
  } else {
    fill.style.width = "0";
    fill.classList.remove("over");
    $("budgetText").textContent = "No budget set";
  }
}

function renderChart() {
  const thisMonth = monthKey(today());
  const totals = {};
  transactions
    .filter((t) => t.type === "expense" && monthKey(t.date) === thisMonth)
    .forEach((t) => (totals[t.category] = (totals[t.category] || 0) + t.amount));

  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  const colors = chartColors();
  $("chartPeriod").textContent = monthLabel(thisMonth);
  $("donutTotal").textContent = money(total);

  const canvas = $("donut");
  const dpr = window.devicePixelRatio || 1;
  const size = 240;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = canvas.style.height = size + "px";
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2, cy = size / 2, r = 104;
  ctx.lineWidth = 14;
  ctx.lineCap = "round";

  if (total === 0) {
    ctx.strokeStyle = cssVar("--chart-grid-2");
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    let start = -Math.PI / 2;
    const gap = entries.length > 1 ? 0.16 : 0;
    entries.forEach(([, v], i) => {
      const angle = (v / total) * Math.PI * 2;
      ctx.strokeStyle = colors[i % colors.length];
      ctx.beginPath();
      ctx.arc(cx, cy, r, start + gap / 2, start + angle - gap / 2);
      ctx.stroke();
      start += angle;
    });
  }

  $("legend").innerHTML = entries.length
    ? entries
        .map(
          ([cat, v], i) =>
            `<li><span class="dot" style="background:${colors[i % colors.length]}"></span>${escapeHtml(cat)}<span class="amt">${money(v)}</span><span class="pct">${Math.round((v / total) * 100)}%</span></li>`
        )
        .join("")
    : `<li class="sub">No expenses recorded this month.</li>`;

  let insight = "";
  if (entries.length) {
    const [topCat, topVal] = entries[0];
    insight = `${isDemo() ? "In this demo" : addressName(user)}, ${topCat.toLowerCase()} leads your spending this month at ${money(topVal)}, ${Math.round((topVal / total) * 100)}% of the total.`;
    if (user.budget > 0) {
      const now = new Date();
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const projected = (total / now.getDate()) * daysInMonth;
      insight +=
        projected > user.budget
          ? ` At this pace you'll reach ${money(projected)}, above your budget.`
          : ` You're on pace to finish within budget.`;
    }
  }
  $("insight").textContent = insight;
}

function renderFilters() {
  const monthSel = $("filterMonth");
  const catSel = $("filterCategory");
  const prevMonth = monthSel.value;
  const prevCat = catSel.value;

  const months = [...new Set(transactions.map((t) => monthKey(t.date)))].sort().reverse();
  monthSel.innerHTML = `<option value="">All months</option>` + months.map((m) => `<option value="${m}">${monthLabel(m)}</option>`).join("");
  monthSel.value = months.includes(prevMonth) ? prevMonth : "";

  const cats = [...new Set(transactions.map((t) => t.category))].sort();
  catSel.innerHTML = `<option value="">All categories</option>` + cats.map((c) => `<option>${escapeHtml(c)}</option>`).join("");
  catSel.value = cats.includes(prevCat) ? prevCat : "";
}

function filteredTransactions() {
  const q = $("search").value.trim().toLowerCase();
  const m = $("filterMonth").value;
  const c = $("filterCategory").value;
  return transactions
    .filter(
      (t) =>
        (!m || monthKey(t.date) === m) &&
        (!c || t.category === c) &&
        (!q || t.desc.toLowerCase().includes(q) || (t.note || "").toLowerCase().includes(q))
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

function renderTable() {
  const rows = filteredTransactions();
  $("txBody").innerHTML = rows
    .map((t) => {
      const sign = t.type === "income" ? "+" : "−";
      const d = new Date(t.date + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
      const note = t.note ? `<span class="note">${escapeHtml(t.note)}</span>` : "";
      const rc = t.hasReceipt ? `<button class="row-btn rc-btn" data-rc="${t.id}" title="View receipt" aria-label="View receipt"><svg class="ic"><use href="#i-receipt"/></svg></button>` : "";
      return `<tr>
        <td>${d}</td>
        <td>${escapeHtml(t.desc)}${rc}${note}</td>
        <td><span class="chip">${escapeHtml(t.category)}</span></td>
        <td>${escapeHtml(t.method)}</td>
        <td class="num ${t.type === "income" ? "amount-in" : "amount-out"}">${sign} ${money(t.amount)}</td>
        <td><button class="row-btn del" data-id="${t.id}" title="Delete" aria-label="Delete entry"><svg class="ic"><use href="#i-trash"/></svg></button></td>
      </tr>`;
    })
    .join("");
  $("emptyState").style.display = rows.length ? "none" : "block";
  $("emptyState").textContent = transactions.length
    ? "No entries match your filters."
    : isDemo()
      ? "Add your first entry to see Aurum at work."
      : `Your ledger awaits its first entry, ${addressName(user)}.`;
}

function render() {
  if (!user) return;
  renderSummary();
  renderFlow();
  renderChart();
  renderFilters();
  renderTable();
}

// ---------- Export ----------
function exportCSV() {
  if (!transactions.length) return toast("Nothing to export yet");
  const header = ["Date", "Type", "Description", "Category", "Payment", "Amount", "Note"];
  const lines = transactions
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) =>
      [t.date, t.type, t.desc, t.category, t.method, t.amount, t.note || ""].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")
    );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `aurum-ledger-${user.username}-${today()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("Ledger exported");
}

// ---------- Init ----------
function init() {
  // Auth screens
  $("loginForm").addEventListener("submit", handleLogin);
  $("forgotBtn").addEventListener("click", handleForgot);
  $("showCreate").addEventListener("click", showCreate);
  $("createBack").addEventListener("click", showSignIn);
  $("resetForm").addEventListener("submit", saveReset);
  $("importOpen").addEventListener("click", openImport);
  $("importLater").addEventListener("click", () => { sessionStorage.setItem(IMPORT_DISMISS_KEY, "1"); refreshImportBar(); });
  $("importForm").addEventListener("submit", runImport);
  $("importCancel").addEventListener("click", () => $("importDialog").close());
  $("createForm").addEventListener("submit", handleCreate);
  $("backToDemo").addEventListener("click", () => {
    showApp();
    if (transactions.length) toast("Your demo entries are still here, but not saved yet.");
  });
  $("demoSignIn").addEventListener("click", () => showAuth("signin"));
  $("demoCreate").addEventListener("click", () => showAuth("create"));
  $("popProfile").addEventListener("click", () => { closeThemeMenu(); openSettings(); });
  $("sName").addEventListener("input", () => syncMonogram($("sAvatar"), $("sName").value));

  // Quick theme switcher
  $("themeBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("themePop").hidden;
    $("userMenu").hidden = true;
    $("userBtn").setAttribute("aria-expanded", "false");
    if (open) renderQuickTheme();
    $("themePop").hidden = !open;
    $("themeBtn").setAttribute("aria-expanded", String(open));
  });
  $("themePop").addEventListener("click", (e) => {
    e.stopPropagation();
    const m = e.target.closest("[data-mode]")?.dataset.mode;
    const k = e.target.closest("[data-theme]")?.dataset.theme;
    if (m && m !== (user.mode || "light")) setLook({ mode: m });
    if (k && k !== user.theme) setLook({ theme: k });
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".theme-menu")) closeThemeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeThemeMenu(); closeMenu(); } });

  // User menu
  $("userBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    if (isDemo()) return showAuth("signin");
    const open = $("userMenu").hidden;
    closeThemeMenu();
    $("userMenu").hidden = !open;
    $("userBtn").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".user-menu")) closeMenu(); });
  $("openSettings").addEventListener("click", openSettings);
  $("signOut").addEventListener("click", async () => { await signOut(); toast("Signed out"); });

  // Settings
  wireAvatarPicker($("sAvatar"));
  wirePicker($("sTheme"), (k) => applyTheme(k, $("sMode").dataset.value));
  wirePicker($("sMode"), (m) => applyTheme($("sTheme").dataset.value, m));
  $("settingsForm").addEventListener("submit", saveSettings);
  $("closeSettings").addEventListener("click", closeSettings);
  $("settings").addEventListener("cancel", () => applyTheme(user.theme));
  $("deleteProfile").addEventListener("click", deleteProfile);

  // Entry form
  document.querySelectorAll('input[name="type"]').forEach((r) => r.addEventListener("change", () => { fillCategories(); suggestCategory(); }));
  $("desc").addEventListener("input", suggestCategory);
  $("category").addEventListener("change", () => { categoryTouched = true; $("autoHint").textContent = ""; });
  $("txForm").addEventListener("submit", addTransaction);

  // Receipt scanning: camera, upload, drag & drop, paste
  ["scanCamera", "scanUpload"].forEach((id) => $(id).addEventListener("change", (e) => handleReceiptFile(e.target.files[0])));
  const zone = $("scanZone");
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("drag");
    handleReceiptFile(e.dataTransfer.files[0]);
  });
  document.addEventListener("paste", (e) => {
    if (!user || document.querySelector("dialog[open]")) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (item) { e.preventDefault(); handleReceiptFile(item.getAsFile()); }
  });
  $("scanClear").addEventListener("click", () => { clearScan(); toast("Receipt removed"); });
  $("scanThumbBtn").addEventListener("click", () => scanned && openReceipt(scanned.thumb, "Scanned receipt"));
  $("rvClose").addEventListener("click", () => $("receiptView").close());
  $("receiptView").addEventListener("click", (e) => { if (e.target === $("receiptView")) $("receiptView").close(); });
  ["desc", "amount", "date", "category", "method"].forEach((id) =>
    $(id).addEventListener("input", () => $(id).classList.remove("from-scan"))
  );

  $("txBody").addEventListener("click", (e) => {
    const rcBtn = e.target.closest(".rc-btn");
    if (rcBtn) {
      const t = transactions.find((x) => x.id === rcBtn.dataset.rc);
      receiptSrc(t).then((src) => (src ? openReceipt(src, t?.desc) : toast("Receipt image not found")));
      return;
    }
    const btn = e.target.closest(".del");
    if (btn && confirm("Remove this entry from your ledger?")) deleteTransaction(btn.dataset.id);
  });
  ["search", "filterMonth", "filterCategory"].forEach((id) => $(id).addEventListener("input", renderTable));

  $("currency").addEventListener("change", (e) => { updateUser({ currency: e.target.value }); render(); });
  $("budgetBtn").addEventListener("click", () => {
    updateUser({ budget: Math.max(0, parseFloat($("budgetInput").value) || 0) });
    render();
    toast(user.budget ? "Budget saved" : "Budget cleared");
  });
  $("exportBtn").addEventListener("click", exportCSV);

  // Sidebar: highlight the section in view; concierge shortcut to the scanner
  const links = [...document.querySelectorAll("#nav a")];
  const spy = new IntersectionObserver(
    (items) => items.forEach((it) => {
      if (it.isIntersecting) links.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${it.target.id}`));
    }),
    { rootMargin: "-35% 0px -60% 0px" }
  );
  ["overview", "entry", "insights", "ledger"].forEach((id) => spy.observe($(id)));
  $("sideScan").addEventListener("click", () => {
    $("entry").scrollIntoView({ behavior: "smooth" });
    $("scanUpload").click();
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => user && renderFlow(), 120);
  });

  // Resume a signed-in session (kept by Supabase in this browser), otherwise start in demo mode
  if (!sb) return enterDemo();
  sb.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") setTimeout(openReset, 300);
    if (event === "SIGNED_OUT" && user && !isDemo()) enterDemo();
  });
  // Only show the demo straight away when no saved sign-in exists, to avoid a flash of the demo
  const hasSaved = Object.keys(localStorage).some((k) => k.startsWith("sb-") && k.endsWith("-auth-token")) || /access_token|code=/.test(location.hash + location.search);
  if (!hasSaved) enterDemo();
  sb.auth.getSession().then(async ({ data }) => {
    if (!data.session) return hasSaved && enterDemo();
    try {
      await openAccount(data.session.user, load(PENDING_KEY, []));
    } catch (ex) {
      if (!user) enterDemo();
      toast(friendlyError(ex));
    }
  });
}

init();
