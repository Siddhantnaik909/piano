require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { parsePhoneNumberFromString } = require("libphonenumber-js");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || "washgo-dev-secret-change-me";
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const authAttempts = new Map();
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "washgo.json");
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

const uid = (prefix = "") => prefix + crypto.randomBytes(7).toString("hex");
const now = () => new Date().toISOString();

// Define common add-ons
const commonAddOns = [
  { id: "addon_tire", name: "Tire Polish", price: 99, duration: 5 },
  { id: "addon_vacuum", name: "Interior Vacuum", price: 149, duration: 10 },
  { id: "addon_wax", name: "Carnauba Wax", price: 299, duration: 15 }
];

const defaultServices = [
  { id: "svc_ext", name: "Exterior Foam Wash", category: "Car", price: 399, duration: 35, oldPrice: 599, image: "/assets/exterior-foam.jpg", active: true, addOns: [commonAddOns[0], commonAddOns[1]] },
  { id: "svc_int", name: "Interior Deep Cleaning", category: "Car", price: 699, duration: 60, oldPrice: 999, image: "/assets/interior-cleaning.jpg", active: true, addOns: [commonAddOns[1], commonAddOns[2]] },
  { id: "svc_cer", name: "9H Ceramic Coating", category: "Car", price: 4999, duration: 120, oldPrice: 7999, image: "/assets/ceramic-coating.jpg", active: true, addOns: [] },
  { id: "svc_bike", name: "Bike Quick Wash", category: "Bike", price: 199, duration: 30, oldPrice: 299, image: "/assets/bike-wash.jpg", active: true, addOns: [commonAddOns[0]] }
];

const BOOKING_STATUSES = {
  PENDING: "pending",
  ASSIGNED: "assigned",
  CONFIRMED: "confirmed",
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};
const PAYMENT_STATUSES = {
  UNPAID: "unpaid",
  PENDING: "pending",
  PAID: "paid",
  REFUNDED: "refunded",
};
function initialDb() {
  return {
    users: [],
    technicians: [
      { id: "tech_aarav", name: "Aarav Patil", phone: "+91 90000 10001", skills: "Car wash, detailing", active: true, createdAt: now() },
      { id: "tech_riya", name: "Riya Shah", phone: "+91 90000 10002", skills: "Bike care, detailing", active: true, createdAt: now() }
    ],
    services: defaultServices,
    bookings: [],
    notifications: [],
    settings: {
      businessName: "WashGo",
      phone: "+91 98765 43210",
      serviceArea: "Ajra & nearby areas",
      pickupFee: 99,
      serviceableLocations: ["Ajra", "Gargoti", "Gadhinglaj", "Kolhapur"] // Specific areas for validation
    }
  };
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const db = initialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    return db;
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    const db = initialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    return db;
  }
}

let db = loadDb();

function saveDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

async function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || "admin@washgo.local").toLowerCase();
  if (!db.users.some(u => u.email === email)) {
    const password = process.env.ADMIN_PASSWORD || "Admin@12345";
    db.users.push({
      id: uid("usr_"),
      name: "WashGo Admin",
      email,
      phone: "",
      passwordHash: await bcrypt.hash(password, 12),
      role: "admin",
      createdAt: now()
    });
    saveDb();
    console.log(`Admin created: ${email}`);
  }
}

function signUser(user) {
  return jwt.sign({ id: user.id, role: user.role, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: "8h" });
}

function authRateLimit(req, res, next) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const entry = authAttempts.get(key);
  const timestamp = Date.now();
  if (!entry || timestamp - entry.startedAt > AUTH_WINDOW_MS) {
    authAttempts.set(key, { startedAt: timestamp, count: 1 });
    return next();
  }
  entry.count += 1;
  if (entry.count > AUTH_MAX_ATTEMPTS) return res.status(429).json({ error: "Too many attempts. Please try again in 15 minutes." });
  next();
}

function cleanText(value, max = 250) { return String(value || "").trim().slice(0, max); }
function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function validPassword(password) {
  return password.length >= 8 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
}
function formatIndianPhone(phone) {
  const parsed = parsePhoneNumberFromString(phone, "IN");
  return parsed?.isValid() ? parsed.format("E.164") : null;
}
function sanitizeAddOns(input, service) {
  const allowed = new Map((service.addOns || []).map(addOn => [addOn.id, addOn]));
  return Array.isArray(input) ? input.map(item => allowed.get(String(item.id || ""))).filter(Boolean).map(addOn => ({ id: addOn.id, name: addOn.name, price: Number(addOn.price), duration: Number(addOn.duration) })) : [];
}
function serviceableAreas() {
  const explicit = Array.isArray(db.settings.serviceableLocations) ? db.settings.serviceableLocations : [];
  const fromLabel = String(db.settings.serviceArea || "")
    .split(/[,/&]+|\band\b|\bnearby\b/gi)
    .map(area => cleanText(area, 60))
    .filter(area => area.length >= 3);
  return [...new Set([...explicit, ...fromLabel, "Ajra", "Gargoti", "Gadhinglaj", "Kolhapur"])];
}
function isServiceableLocation(location) {
  const text = String(location || "").trim().toLowerCase();
  return serviceableAreas().some(area => text.includes(String(area).toLowerCase()));
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Authentication required" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired session" });
  }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin access required" });
  next();
}

function safeUser(u) {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, createdAt: u.createdAt };
}

function makeNotification({ type = "info", title, message, bookingId = null, userId = null }) {
  const n = { id: uid("ntf_"), type, title, message, bookingId, userId, read: false, createdAt: now() };
  db.notifications.unshift(n);
  if (db.notifications.length > 2000) db.notifications.length = 2000;
  saveDb();
  return n;
}

async function sendEmail(to, subject, html) {
  if (!to || !process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return false;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to, subject, html
  });
  return true;
}

// Middleware to optionally authenticate a user (for endpoints that can be used by both authenticated and unauthenticated users)
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (token) {
    try {
      req.user = jwt.verify(token, JWT_SECRET);
    } catch (e) {
      console.warn("Optional auth: Invalid token, proceeding without user context.");
    }
  }
  next();
}

function publicBooking(b) {
  const service = db.services.find(s => s.id === b.serviceId);
  const tech = db.technicians.find(t => t.id === b.technicianId);
  const { publicToken, stripeSessionId, stripeCustomerId, paymentIntent, ...safeBooking } = b;
  return {
    ...safeBooking,
    serviceName: service?.name || b.serviceName,
    technicianName: tech?.name || null,
    trackingUrl: `/track.html?id=${encodeURIComponent(b.id)}&token=${encodeURIComponent(b.publicToken)}`,
    rating: b.rating || null,
    ratingComment: b.ratingComment || null,
    ratedAt: b.ratedAt || null,
  };
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "WashGo API", time: now() }));

app.get("/api/services", (req, res) => {
  res.json(db.services.filter(s => s.active));
});

app.get("/api/settings", (req, res) => res.json(db.settings));

app.get("/api/service-area-check", (req, res) => {
  const location = cleanText(req.query.location, 180);
  if (location.length < 3) return res.status(400).json({ error: "Enter a location to check." });
  res.json({ isServiceable: isServiceableLocation(location), serviceableAreas: serviceableAreas() });
});

app.post("/api/auth/login", authRateLimit, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.users.find(u => u.email === email);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  res.json({ token: signUser(user), user: safeUser(user) });
});

app.post("/api/auth/register", authRateLimit, async (req, res) => {
  const name = cleanText(req.body.name, 80);
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = formatIndianPhone(req.body.phone);
  const password = String(req.body.password || "");

  if (name.length < 2 || !validEmail(email) || !phone || !validPassword(password)) return res.status(400).json({ error: "Enter a name, valid email and Indian mobile number. Password needs 8+ characters with upper, lower and a number." });
  if (db.users.some(u => u.email === email)) return res.status(400).json({ error: "Email already registered" });
  const pwHash = await bcrypt.hash(password, 12);
  const user = { id: uid("usr_"), name, email, phone, passwordHash: pwHash, role: "customer", createdAt: now() };
  db.users.push(user);
  saveDb();
  res.status(201).json({ token: signUser(user), user: safeUser(user) });
});

app.post("/api/auth/forgot-password", authRateLimit, async (req, res) => {
  const email = cleanText(req.body.email, 120).toLowerCase();
  const user = db.users.find(u => u.email === email);
  if (user) {
    const token = crypto.randomBytes(32).toString("hex");
    user.resetTokenHash = crypto.createHash("sha256").update(token).digest("hex");
    user.resetTokenExpiresAt = Date.now() + 15 * 60 * 1000;
    saveDb();
    const link = `${req.protocol}://${req.get("host")}/?reset=${token}`;
    try { await sendEmail(user.email, "Reset your WashGo password", `<p>Use this link within 15 minutes:</p><p><a href="${link}">Reset password</a></p>`); } catch (error) { console.error("Password reset email failed", error.message); }
  }
  res.json({ message: "If that email is registered, a reset link has been sent." });
});

app.post("/api/auth/reset-password", authRateLimit, async (req, res) => {
  const token = String(req.body.token || "");
  const password = String(req.body.password || "");
  if (!token || !validPassword(password)) return res.status(400).json({ error: "Use a valid reset link and a strong password." });
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const user = db.users.find(u => u.resetTokenHash === hash && u.resetTokenExpiresAt > Date.now());
  if (!user) return res.status(400).json({ error: "This reset link is invalid or has expired." });
  user.passwordHash = await bcrypt.hash(password, 12);
  delete user.resetTokenHash; delete user.resetTokenExpiresAt;
  saveDb();
  res.json({ message: "Password reset. You can now sign in." });
});

app.get("/api/auth/me", auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(401).json({ error: "User no longer exists" });
  res.json(safeUser(user));
});

app.patch("/api/me/profile", auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  const name = req.body.name === undefined ? user.name : cleanText(req.body.name, 80);
  const phone = req.body.phone === undefined ? user.phone : formatIndianPhone(req.body.phone);
  if (name.length < 2 || !phone) return res.status(400).json({ error: "Enter a valid name and Indian mobile number." });
  user.name = name; user.phone = phone; saveDb();
  res.json(safeUser(user));
});

app.get("/api/me/preferences", auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  res.json({ vehicles: user?.savedVehicles || [], addresses: user?.savedAddresses || [] });
});
app.patch("/api/me/preferences", auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (Array.isArray(req.body.vehicles)) user.savedVehicles = req.body.vehicles.map(v => cleanText(v, 40)).filter(Boolean).slice(0, 8);
  if (Array.isArray(req.body.addresses)) user.savedAddresses = req.body.addresses.map(a => cleanText(a, 180)).filter(Boolean).slice(0, 8);
  saveDb(); res.json({ vehicles: user.savedVehicles || [], addresses: user.savedAddresses || [] });
});

app.post("/api/bookings", optionalAuth, async (req, res) => {
  const {
    customerName, phone, email, vehicleType = "Car", serviceId,
    location, pickupDrop = false, preferredDate, preferredTime,
    notes = "", paymentMethod = "Cash on Service"
  } = req.body;

  if (!customerName || !phone || !serviceId || !location || !preferredDate || !preferredTime) {
    return res.status(400).json({ error: "Name, phone, service, location, date and time are required" });
  }

  // --- Service Area Check (Server-side) ---
  if (!isServiceableLocation(location)) {
    return res.status(400).json({ error: "Service not available in the specified location." });
  }

  const phoneNumber = parsePhoneNumberFromString(phone, 'IN'); // Assuming 'IN' (India) as the default region
  if (!phoneNumber || !phoneNumber.isValid()) {
    return res.status(400).json({ error: "Please provide a valid phone number." });
  }
  const formattedPhone = phoneNumber.format('E.164'); // Standardized format, e.g., +919876543210

  const service = db.services.find(s => s.id === serviceId && s.active);
  if (!service) return res.status(400).json({ error: "Selected service is not available" });

  // Support optional addOns: [{ name, price, duration }]
  const addOns = sanitizeAddOns(req.body.addOns, service);
  const addOnsTotal = addOns.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
  const addOnsDuration = addOns.reduce((sum, a) => sum + (Number(a.duration) || 0), 0);

  const booking = {
    id: uid("WG-").toUpperCase(),
    publicToken: crypto.randomBytes(18).toString("hex"),
    customerName: cleanText(customerName, 80),
    phone: formattedPhone,
    email: cleanText(email, 120).toLowerCase(),
    userId: req.user?.role === "customer" ? req.user.id : null,
    vehicleType,
    serviceId,
    serviceName: service.name,
    price: Number(service.price) + addOnsTotal + (pickupDrop ? Number(db.settings.pickupFee || 99) : 0),
    basePrice: Number(service.price),
    addOns,
    addOnsDuration,
    pickupDrop: Boolean(pickupDrop),
    location: String(location).trim(),
    preferredDate,
    preferredTime,
    notes: String(notes).trim(),
    paymentMethod: String(paymentMethod).trim(),
    paymentStatus: paymentMethod === "Online" ? PAYMENT_STATUSES.PENDING : PAYMENT_STATUSES.UNPAID,
    status: "pending",
    technicianId: null,
    rating: null, // New field for customer rating
    ratingComment: null, // New field for customer rating comment
    createdAt: now(),
    ratedAt: null, // Timestamp when rated
    updatedAt: now()
  };

  db.bookings.unshift(booking);
  makeNotification({
    type: "booking",
    title: "New booking received",
    message: `${booking.customerName} booked ${service.name} for ${booking.preferredDate} at ${booking.preferredTime}.`,
    bookingId: booking.id
  });

  try {
    await sendEmail(
      booking.email,
      `WashGo booking ${booking.id}`,
      `<h2>Booking confirmed</h2><p>Your WashGo booking <b>${booking.id}</b> is received.</p><p>Status: Pending assignment.</p>`
    );
  } catch (e) {
    console.error("Email notification failed:", e.message);
  }

  res.status(201).json({ booking: publicBooking(booking), message: "Booking created successfully" });
});

// Create a booking and start a Stripe Checkout session (if configured)
app.post('/api/payments/create-checkout', optionalAuth, async (req, res) => {
  if (!process.env.STRIPE_SECRET) return res.status(501).json({ error: 'Stripe not configured on server' });
  // Reuse booking creation logic but mark payment pending
  const { customerName, phone, email, vehicleType = 'Car', serviceId, location, pickupDrop = false, preferredDate, preferredTime, notes = '', addOns = [] } = req.body;
  if (!customerName || !phone || !serviceId || !location || !preferredDate || !preferredTime) {
    return res.status(400).json({ error: 'Name, phone, service, location, date and time are required' });
  }
  const phoneNumber = parsePhoneNumberFromString(phone, 'IN');
  if (!phoneNumber || !phoneNumber.isValid()) return res.status(400).json({ error: 'Please provide a valid phone number.' });
  const formattedPhone = phoneNumber.format('E.164');
  const service = db.services.find(s => s.id === serviceId && s.active);
  if (!service) return res.status(400).json({ error: 'Selected service is not available' });
  const addOnsSanitized = sanitizeAddOns(addOns, service);

  // --- Service Area Check (Server-side for online payments) ---
  if (!isServiceableLocation(location)) {
    return res.status(400).json({ error: "Service not available in the specified location." });
  }
  const addOnsTotal = addOnsSanitized.reduce((s,a)=>s+(Number(a.price)||0),0);

  const booking = {
    id: uid('WG-').toUpperCase(),
    publicToken: crypto.randomBytes(18).toString('hex'),
    customerName: String(customerName).trim(),
    phone: formattedPhone,
    email: cleanText(email, 120).toLowerCase(),
    userId: req.user?.role === "customer" ? req.user.id : null,
    vehicleType,
    serviceId,
    serviceName: service.name,
    price: Number(service.price) + addOnsTotal + (pickupDrop?Number(db.settings.pickupFee||99):0),
    basePrice: Number(service.price),
    pickupDrop: Boolean(pickupDrop),
    location: String(location).trim(),
    preferredDate,
    preferredTime,
    notes: String(notes).trim(),
    paymentMethod: 'Online',
    paymentStatus: PAYMENT_STATUSES.PENDING,
    status: BOOKING_STATUSES.PENDING,
    technicianId: null,
    addOns: addOnsSanitized,
    addOnsDuration: addOnsSanitized.reduce((s,a)=>s+(Number(a.duration)||0),0),
    rating: null,
    ratingComment: null,
    ratedAt: null,
    createdAt: now(),
    updatedAt: now()
  };

  db.bookings.unshift(booking);
  saveDb();

  // Create Stripe Checkout session
  try {
    const stripe = require('stripe')(process.env.STRIPE_SECRET);
    const priceItems = [];
    priceItems.push({
      price_data: {
        currency: 'inr',
        product_data: { name: service.name },
        unit_amount: Math.round(Number(service.price) * 100)
      },
      quantity: 1
    });
    for (const a of addOnsSanitized) {
      priceItems.push({ price_data: { currency: 'inr', product_data: { name: a.name }, unit_amount: Math.round(Number(a.price) * 100) }, quantity: 1 });
    }
    if (pickupDrop) {
      priceItems.push({ price_data: { currency: 'inr', product_data: { name: 'Pickup & drop' }, unit_amount: Math.round(Number(db.settings.pickupFee||99) * 100) }, quantity: 1 });
    }

    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.get('host');
    // Use a dedicated thank-you page after successful payment
    const successUrl = `${protocol}://${host}/thankyou.html?id=${encodeURIComponent(booking.id)}&token=${encodeURIComponent(booking.publicToken)}`;
    const cancelUrl = `${protocol}://${host}/`;

    // Create or reuse a Stripe customer when email is available
    let stripeCustomerId = null;
    if (booking.email) {
      const existingUser = db.users.find(u => u.email === booking.email.toLowerCase());
      if (existingUser && existingUser.stripeCustomerId) {
        stripeCustomerId = existingUser.stripeCustomerId;
      } else {
        const cust = await stripe.customers.create({ email: booking.email, name: booking.customerName, phone: booking.phone });
        stripeCustomerId = cust.id;
        if (existingUser) {
          existingUser.stripeCustomerId = stripeCustomerId;
          saveDb();
        } else {
          booking.stripeCustomerId = stripeCustomerId;
          saveDb();
        }
      }
    }

    // Server-side price validation: compute expected total in paise
    const computedTotal = Math.round((Number(service.price) + addOnsTotal + (pickupDrop?Number(db.settings.pickupFee||99):0)) * 100);
    // If client supplied a total, verify it matches server computed total
    if (req.body.total !== undefined) {
      const clientTotalCents = Math.round(Number(req.body.total || 0) * 100);
      if (isNaN(clientTotalCents) || clientTotalCents !== computedTotal) {
        return res.status(400).json({ error: 'Order total mismatch. Please refresh and try again.' });
      }
    }

    const sessionParams = {
      payment_method_types: ['card'],
      mode: 'payment',
      line_items: priceItems,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: { bookingId: booking.id }
    };
    if (stripeCustomerId) sessionParams.customer = stripeCustomerId; else if (booking.email) sessionParams.customer_email = booking.email;

    const session = await stripe.checkout.sessions.create(sessionParams);

    // Save session id to booking for reference
    booking.stripeSessionId = session.id;
    saveDb();

    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe error', err.message);
    return res.status(500).json({ error: 'Payment initialization failed' });
  }
});

// Stripe webhook to mark bookings paid
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    if (process.env.STRIPE_WEBHOOK_SECRET) {
      const stripe = require('stripe')(process.env.STRIPE_SECRET);
      event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    } else {
      event = JSON.parse(req.body.toString());
    }
  } catch (err) {
    console.error('Webhook error', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const bookingId = session.metadata && session.metadata.bookingId;
    if (bookingId) {
      const b = db.bookings.find(x => x.id === bookingId);
      if (b) {
        b.paymentStatus = PAYMENT_STATUSES.PAID;
        b.paymentIntent = session.payment_intent || session.payment_intent;
        // Move booking to confirmed if it was pending
        if (b.status === BOOKING_STATUSES.PENDING) b.status = BOOKING_STATUSES.CONFIRMED;
        b.updatedAt = now();
        saveDb();
        makeNotification({ type: 'status', title: 'Payment received', message: `Payment received for ${b.id}`, bookingId: b.id });
        // Send receipt email to customer if possible
        if (b.email) {
          try {
            const receiptHtml = `<h2>Payment received</h2><p>Thank you, <b>${escapeHtml(b.customerName || '')}</b>. We have received payment for booking <b>${b.id}</b>.</p><p>Amount: <b>₹${(Number(b.price)||0).toFixed(2)}</b></p><p>Track your booking: <a href="${req.protocol + '://' + req.get('host')}/track.html?id=${encodeURIComponent(b.id)}&token=${encodeURIComponent(b.publicToken)}">View booking</a></p>`;
            await sendEmail(b.email, `WashGo receipt — ${b.id}`, receiptHtml);
          } catch (e) {
            console.error('Failed to send receipt email:', e.message);
          }
        }
      }
    }
  }
  res.json({ received: true });
});

// Get bookings for logged-in user
app.get('/api/me/bookings', auth, (req, res) => {
  const items = db.bookings.filter(b => b.phone === db.users.find(u => u.id === req.user.id)?.phone || b.userId === req.user.id || b.email === req.user.email);
  res.json(items.map(publicBooking));
});

// Allow customers to modify or cancel their booking with rules
app.patch('/api/bookings/:id', auth, async (req, res) => {
  const b = db.bookings.find(x => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: 'Booking not found' });
  // Only allow the booking owner or admin
  const user = db.users.find(u => u.id === req.user.id);
  const isOwner = user && (b.userId === user.id || b.email === user.email || b.phone === user.phone);
  if (!isOwner && req.user.role !== 'admin') return res.status(403).json({ error: 'Not authorized to modify this booking' });

  // Cancellation / modification policy: disallow changes within 12 hours of preferredDate/time
  const cutoffHours = 12;
  const nowDate = new Date();
  const bookingDate = new Date(b.preferredDate + 'T00:00:00');
  // Attempt to parse approximate time from preferredTime (first hour) — if fails, treat as full-day
  const timeMatch = String(b.preferredTime || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (timeMatch) {
    let hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    const ampm = timeMatch[3].toUpperCase();
    if (ampm === 'PM' && hour !== 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    bookingDate.setHours(hour, minute, 0, 0);
  }
  const hoursUntil = (bookingDate - nowDate) / 36e5;

  if (req.body.action === 'cancel') {
    if (hoursUntil < cutoffHours && req.user.role !== 'admin') return res.status(400).json({ error: `Cancellations are not allowed within ${cutoffHours} hours of the scheduled time` });
    b.status = BOOKING_STATUSES.CANCELLED;
    b.updatedAt = now();
    saveDb();
    makeNotification({ type: 'status', title: 'Booking cancelled', message: `Booking ${b.id} was cancelled.`, bookingId: b.id, userId: user?.id || null });
    return res.json(publicBooking(b));
  }

  // Allow limited modifications: date, time, location, serviceId (only if outside cutoff)
  if (hoursUntil < cutoffHours && req.user.role !== 'admin') return res.status(400).json({ error: `Modifications are not allowed within ${cutoffHours} hours of the scheduled time` });
  if (req.body.preferredDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.preferredDate))) return res.status(400).json({ error: "Use a valid service date." });
  if (req.body.preferredTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(req.body.preferredTime))) return res.status(400).json({ error: "Use a valid service time." });
  const allowed = ['preferredDate','preferredTime','location','serviceId','notes','pickupDrop'];
  allowed.forEach(k => { if (req.body[k] !== undefined) b[k] = req.body[k]; });
  // Recalculate price if service changed or addOns provided
  if (req.body.serviceId) {
    const svc = db.services.find(s => s.id === b.serviceId);
    if (!svc) return res.status(400).json({ error: 'Selected service is not available' });
    b.basePrice = Number(svc.price);
    b.price = Number(svc.price) + (b.addOns?.reduce((s,a)=>s+(Number(a.price)||0),0)||0) + (b.pickupDrop?Number(db.settings.pickupFee||99):0);
  }
  if (Array.isArray(req.body.addOns)) {
    const svc = db.services.find(s => s.id === b.serviceId);
    b.addOns = sanitizeAddOns(req.body.addOns, svc || { addOns: [] });
    b.addOnsDuration = b.addOns.reduce((s,a)=>s+(Number(a.duration)||0),0);
    b.price = Number(b.basePrice) + b.addOns.reduce((s,a)=>s+(Number(a.price)||0),0) + (b.pickupDrop?Number(db.settings.pickupFee||99):0);
  }
  b.updatedAt = now();
  saveDb();
  makeNotification({ type: 'status', title: 'Booking updated', message: `Booking ${b.id} was updated.`, bookingId: b.id, userId: user?.id || null });
  res.json(publicBooking(b));
});

app.post('/api/bookings/:id/rate', async (req, res) => {
  const booking = db.bookings.find(b => b.id === req.params.id);
  const rating = Number(req.body.rating);
  const comment = cleanText(req.body.comment, 600);
  const publicToken = String(req.body.publicToken || "");
  if (!booking || publicToken.length !== booking.publicToken.length || !crypto.timingSafeEqual(Buffer.from(publicToken), Buffer.from(booking.publicToken))) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (booking.status !== BOOKING_STATUSES.COMPLETED) return res.status(400).json({ error: "Ratings are available after the service is completed." });
  if (booking.rating) return res.status(409).json({ error: "This booking has already been rated." });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "Choose a rating from 1 to 5." });
  booking.rating = rating; booking.ratingComment = comment; booking.ratedAt = now(); booking.updatedAt = now();
  saveDb();
  makeNotification({ type: "review", title: "New customer rating", message: `${booking.id} received ${rating}/5 stars.`, bookingId: booking.id, userId: booking.userId || null });
  res.status(201).json({ message: "Thank you for your rating." });
});

// Simple slot availability endpoint: returns available time slots for a date and service
app.get('/api/slots', (req, res) => {
  const date = String(req.query.date || '').trim();
  if (!date) return res.status(400).json({ error: 'date is required (YYYY-MM-DD)' });
  // predefined slots
  const allSlots = [
    '09:00 AM - 11:00 AM',
    '11:00 AM - 01:00 PM',
    '01:00 PM - 03:00 PM',
    '03:00 PM - 05:00 PM',
    '05:00 PM - 07:00 PM'
  ];
  const capacity = Math.max(1, db.technicians.filter(t=>t.active).length);
  const bookingsForDate = db.bookings.filter(b => b.preferredDate === date && b.status !== BOOKING_STATUSES.CANCELLED);
  const slotCounts = {};
  bookingsForDate.forEach(b => { slotCounts[b.preferredTime] = (slotCounts[b.preferredTime]||0) + 1; });
  const result = allSlots.map(s => ({ slot: s, available: (slotCounts[s]||0) < capacity }));
  res.json({ date, capacity, slots: result });
});

// More granular availability endpoint for the new booking wizard
app.get('/api/availability', (req, res) => {
  const date = String(req.query.date || '').trim();
  if (!date) return res.status(400).json({ error: 'date is required (YYYY-MM-DD)' });

  // Define granular, bookable time slots (e.g., on the hour)
  const allSlots = [
    '09:00', '10:00', '11:00', '12:00', 
    '14:00', '15:00', '16:00', '17:00'
  ];

  // Capacity is the number of active technicians
  const capacity = Math.max(1, db.technicians.filter(t => t.active).length);
  
  // Get all non-cancelled bookings for the selected date
  const bookingsForDate = db.bookings.filter(b => 
    b.preferredDate === date && b.status !== BOOKING_STATUSES.CANCELLED
  );

  // Count how many bookings exist for each specific time
  const slotCounts = {};
  bookingsForDate.forEach(b => { slotCounts[b.preferredTime] = (slotCounts[b.preferredTime] || 0) + 1; });

  res.json(allSlots.map(time => ({ time, available: (slotCounts[time] || 0) < capacity })));
});

app.get("/api/bookings/public/:id", (req, res) => {
  const b = db.bookings.find(x => x.id === req.params.id && x.publicToken === req.query.token);
  if (!b) return res.status(404).json({ error: "Booking not found" });
  const events = db.notifications
    .filter(n => n.bookingId === b.id)
    .slice(0, 20)
    .map(n => ({ title: n.title, message: n.message, createdAt: n.createdAt }));
  res.json({ booking: publicBooking(b), events });
});

app.get("/api/admin/dashboard", auth, adminOnly, (req, res) => {
  const today = new Date().toISOString().slice(0,10);
  const bookings = db.bookings;

  const chartData = [];
  for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const dateString = d.toISOString().slice(0, 10);
      chartData.push({
          date: dateString,
          day: d.toLocaleDateString('en-US', { weekday: 'short' }),
          count: bookings.filter(b => b.createdAt.startsWith(dateString)).length
      });
  }

  res.json({
    counts: {
      total: bookings.length,
      today: bookings.filter(b => b.preferredDate === today).length,
      pending: bookings.filter(b => b.status === BOOKING_STATUSES.PENDING).length,
      inProgress: bookings.filter(b => b.status === BOOKING_STATUSES.IN_PROGRESS).length,
      revenue: bookings.filter(b => b.status === BOOKING_STATUSES.COMPLETED).reduce((a,b) => a + Number(b.price || 0), 0)
    },
    recent: bookings.slice(0, 8).map(publicBooking),
    chartData
  });
});

app.get("/api/admin/bookings", auth, adminOnly, (req, res) => {
  let items = db.bookings.map(publicBooking);
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = String(req.query.status || "");
  if (q) items = items.filter(b => [b.id,b.customerName,b.phone,b.serviceName,b.location].join(" ").toLowerCase().includes(q));
  if (status && status !== "all") items = items.filter(b => b.status === status);

  const total = items.length;
  const page = parseInt(req.query.page || '1', 10);
  const limit = parseInt(req.query.limit || '15', 10);
  const { sort = "createdAt", dir = "desc" } = req.query;
  if (sort) {
    items.sort((a, b) => {
      const valA = a[sort];
      const valB = b[sort];
      let comparison = 0;
      if (valA > valB) comparison = 1;
      else if (valA < valB) comparison = -1;
      return dir === 'asc' ? comparison : -comparison;
    });
  }

  const startIndex = (page - 1) * limit;
  const paginatedItems = items.slice(startIndex, startIndex + limit);

  res.json({ items: paginatedItems, total, page, limit });
});

app.get("/api/admin/bookings/:id", auth, adminOnly, (req, res) => {
  const b = db.bookings.find(x => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: "Booking not found" });
  res.json(publicBooking(b));
});

app.patch("/api/admin/bookings/:id", auth, adminOnly, async (req, res) => {
  const b = db.bookings.find(x => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: "Booking not found" });

  const allowedStatus = Object.values(BOOKING_STATUSES);
  if (req.body.status && allowedStatus.includes(req.body.status)) b.status = req.body.status;
  if (req.body.technicianId !== undefined) {
    const tech = db.technicians.find(t => t.id === req.body.technicianId && t.active);
    if (req.body.technicianId && !tech) return res.status(400).json({ error: "Technician not found" });
    b.technicianId = req.body.technicianId || null;
    if (tech && b.status === BOOKING_STATUSES.PENDING) b.status = BOOKING_STATUSES.ASSIGNED;
    if (tech) makeNotification({ // Only notify if a tech is actually assigned
      type: "assignment",
      title: "Technician assigned",
      message: `${tech ? tech.name : "Technician"} has been assigned to booking ${b.id}.`,
      bookingId: b.id
    });
  }
  if (req.body.paymentStatus) b.paymentStatus = req.body.paymentStatus;
  if (req.body.notes !== undefined) b.notes = String(req.body.notes);
  b.updatedAt = now();
  saveDb();

  makeNotification({
    type: "status",
    title: `Booking ${b.status.replace("_"," ")}`,
    message: `Your booking ${b.id} is now ${b.status.replace("_"," ")}.`,
    bookingId: b.id
  });

  if (b.email) {
    try {
      await sendEmail(b.email, `WashGo update — ${b.id}`, `<p>Your WashGo booking <b>${b.id}</b> is now <b>${b.status.replace("_"," ")}</b>.</p>`);
    } catch (e) {
      console.error("Email notification failed:", e.message);
    }
  }

  res.json(publicBooking(b));
});

app.delete("/api/admin/bookings/:id", auth, adminOnly, (req, res) => {
  const before = db.bookings.length;
  db.bookings = db.bookings.filter(b => b.id !== req.params.id);
  if (db.bookings.length === before) return res.status(404).json({ error: "Booking not found" });
  saveDb();
  res.json({ ok: true });
});

app.get("/api/admin/technicians", auth, adminOnly, (req, res) => res.json(db.technicians));

app.post("/api/admin/technicians", auth, adminOnly, (req, res) => {
  const { name, phone, skills = "" } = req.body;

  // Validate name
  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    return res.status(400).json({ error: "Technician name is required and must be at least 2 characters long." });
  }
  // Validate phone
  const phoneNumber = parsePhoneNumberFromString(phone, 'IN'); // Assuming 'IN' (India) as the default region
  if (!phoneNumber || !phoneNumber.isValid()) {
    return res.status(400).json({ error: "Please provide a valid phone number." });
  }
  const formattedPhone = phoneNumber.format('E.164');

  const tech = { id: uid("tech_"), name: name.trim(), phone: formattedPhone, skills: skills.trim(), active: true, createdAt: now() };
  db.technicians.push(tech);
  saveDb();
  res.status(201).json(tech);
});

app.patch("/api/admin/technicians/:id", auth, adminOnly, (req, res) => {
  const t = db.technicians.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: "Technician not found" });
  ["name","phone","skills","active"].forEach(k => { if (req.body[k] !== undefined) t[k] = req.body[k]; });
  saveDb();
  res.json(t);
});

app.delete("/api/admin/technicians/:id", auth, adminOnly, (req, res) => {
  const before = db.technicians.length;
  db.technicians = db.technicians.filter(t => t.id !== req.params.id);
  if (db.technicians.length === before) return res.status(404).json({ error: "Technician not found" });
  saveDb();
  res.json({ ok: true });
});

app.get("/api/admin/export/technicians", auth, adminOnly, (req, res) => {
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=washgo-technicians.csv");
  const rows = db.technicians;
  const headers = ["id", "name", "phone", "skills", "active", "createdAt"];
  const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  res.send([headers.join(","), ...rows.map(r => headers.map(h => esc(r[h])).join(","))].join("\n"));
});

app.get("/api/admin/services", auth, adminOnly, (req, res) => res.json(db.services));

app.post("/api/admin/services", auth, adminOnly, (req, res) => {
  const { name, category = "Car", price, duration = 30, oldPrice = 0, image = "" } = req.body;

  if (!name || typeof name !== 'string' || name.trim().length < 3) {
    return res.status(400).json({ error: "Service name is required and must be at least 3 characters." });
  }
  if (!['Car', 'Bike'].includes(category)) {
    return res.status(400).json({ error: "Category must be either 'Car' or 'Bike'." });
  }
  if (price === undefined || isNaN(Number(price)) || Number(price) <= 0) {
    return res.status(400).json({ error: "A valid positive price is required." });
  }
  if (duration === undefined || isNaN(Number(duration)) || Number(duration) <= 0) {
    return res.status(400).json({ error: "A valid positive duration is required." });
  }
  if (oldPrice !== undefined && (isNaN(Number(oldPrice)) || Number(oldPrice) < 0)) {
    return res.status(400).json({ error: "Old price must be a valid non-negative number." });
  }

  const service = { id: uid("svc_"), name: name.trim(), category, price: Number(price), duration: Number(duration), oldPrice: Number(oldPrice), image: image.trim(), active: true };
  db.services.push(service);
  saveDb();
  res.status(201).json(service);
});

app.patch("/api/admin/services/:id", auth, adminOnly, (req, res) => {
  const s = db.services.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Service not found" });
  ["name","category","price","duration","oldPrice","image","active"].forEach(k => {
    if (req.body[k] !== undefined) s[k] = ["price","duration","oldPrice"].includes(k) ? Number(req.body[k]) : req.body[k];
  });
  saveDb();
  res.json(s);
});

app.delete("/api/admin/services/:id", auth, adminOnly, (req, res) => {
  const before = db.services.length;
  db.services = db.services.filter(s => s.id !== req.params.id);
  if (db.services.length === before) return res.status(404).json({ error: "Service not found" });
  saveDb();
  res.json({ ok: true });
});

app.get("/api/admin/export/services", auth, adminOnly, (req, res) => {
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=washgo-services.csv");
  const rows = db.services;
  const headers = ["id", "name", "category", "price", "duration", "oldPrice", "image", "active"];
  const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  res.send([headers.join(","), ...rows.map(r => headers.map(h => esc(r[h])).join(","))].join("\n"));
});

app.get("/api/admin/notifications", auth, adminOnly, (req, res) => {
  res.json(db.notifications.slice(0, 100));
});

app.patch("/api/admin/notifications/:id/read", auth, adminOnly, (req, res) => {
  const n = db.notifications.find(x => x.id === req.params.id);
  if (!n) return res.status(404).json({ error: "Notification not found" });
  n.read = true;
  saveDb();
  res.json(n);
});

app.patch("/api/admin/settings", auth, adminOnly, (req, res) => {
  Object.assign(db.settings, {
    businessName: req.body.businessName ?? db.settings.businessName,
    phone: req.body.phone ?? db.settings.phone,
    serviceArea: req.body.serviceArea ?? db.settings.serviceArea,
    pickupFee: req.body.pickupFee !== undefined ? Number(req.body.pickupFee) : db.settings.pickupFee
  });
  saveDb();
  res.json(db.settings);
});

app.get("/api/admin/export/bookings", auth, adminOnly, (req, res) => {
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=washgo-bookings.csv");
  const rows = db.bookings;
  const headers = ["id","customerName","phone","email","vehicleType","serviceName","price","pickupDrop","location","preferredDate","preferredTime","paymentStatus","status","technicianId","createdAt"];
  const esc = v => `"${String(v ?? "").replace(/"/g,'""')}"`;
  res.send([headers.join(","), ...rows.map(r => headers.map(h => esc(h === "serviceName" ? (db.services.find(s=>s.id===r.serviceId)?.name || r.serviceName) : r[h])).join(","))].join("\n"));
});

app.use(express.static(PUBLIC_DIR));

app.get("*", (req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));

seedAdmin().then(() => {
  app.listen(PORT, () => console.log(`WashGo running at http://localhost:${PORT}`));
});
