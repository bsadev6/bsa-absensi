/* =========================================================
   Lapisan API.
   DEMO_MODE = true  -> semua fungsi memakai data simulasi.
   DEMO_MODE = false -> memanggil backend Express di API_BASE_URL.

   Kontrak endpoint yang diasumsikan:
     POST /auth/login                     { nip, pin } -> { token, employee }
     POST /attendance/location-check      { lat, lng, accuracy }
                                           -> { inside, distance, site, zone, nearest, token, expiresAt }
                                           zone:    { id, name, lat, lng, radius } | null
                                           nearest: { id, name, lat, lng, radius, distance }
                                          site: { id, name, address, timezone, zones: [...] }
     POST /attendance/punch               multipart: photo, token, lat, lng, accuracy, type
     GET  /attendance/history?month=YYYY-MM
     GET  /attendance/today
     GET  /time                           -> { now: <epoch ms> }

   Absen boleh dikirim berulang. Backend menyimpan jam masuk paling awal
   dan jam pulang paling akhir per tanggal.
   ========================================================= */

import { getParts, fmtHM, dateKey, monthKey, toMinutes } from "./time.js";
import { distanceMeters } from "./geo.js";

const CFG = window.APP_CONFIG;
const DEMO = Boolean(CFG.DEMO_MODE);
const STORE_KEY = "presensi.demo.v1";

// Sesi login (token + profil karyawan) supaya refresh tidak kembali ke
// layar login. Tidak menyimpan PIN — hanya token dan data profil.
const SESSION_KEY = "presensi.session.v1";

const EMPLOYEE = {
  id: "emp-1001",
  nip: "1001",
  name: "Andi Firmansyah",
  role: "Programmer, TI",
  initials: "AF",
  site: {
    id: "site-hq",
    name: CFG.SITE.name,
    address: null,
    timezone: CFG.TIMEZONE,
    zones: CFG.SITE.zones.map((zone) => ({ ...zone })),
  },
  shift: {
    name: "Shift Reguler",
    start: CFG.SHIFT.start,
    end: CFG.SHIFT.end,
    lateToleranceMinutes: CFG.SHIFT.lateToleranceMinutes,
    off: false,
  },
  schedule: "Jadwal Reguler",
  device: { label: "Chrome · Android", registered: true },
};

/* ----------------------------- util ----------------------------- */

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStore(store) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* localStorage bisa diblokir; demo tetap jalan di memori sesi ini. */
  }
}

function saveSession(token, employee) {
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token, employee, savedAt: Date.now() })
    );
  } catch {
    /* mode privat: sesi hanya bertahan di memori untuk halaman ini. */
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.token || !data?.employee) return null;
    return data;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* noop */
  }
}

function computeStatus(hhmm) {
  const late = toMinutes(hhmm) - toMinutes(CFG.SHIFT.start) - CFG.SHIFT.lateToleranceMinutes;
  return late > 0
    ? { status: "terlambat", lateMinutes: late }
    : { status: "tepat", lateMinutes: 0 };
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/* -------------------------- demo store -------------------------- */

function seedMonth(year, month, upToDay) {
  const out = [];
  for (let day = 1; day <= upToDay; day += 1) {
    // 05:00 UTC = 12:00 WIB pada tanggal yang sama.
    const dt = new Date(Date.UTC(year, month - 1, day, 5));
    const weekday = dt.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;

    const inMin = 7 * 60 + 40 + randomInt(0, 49);
    const outMin = 16 * 60 + randomInt(0, 55);
    const hhmm = `${String(Math.floor(inMin / 60)).padStart(2, "0")}:${String(inMin % 60).padStart(2, "0")}`;
    const status = computeStatus(hhmm);

    out.push({
      id: `demo-${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`,
      date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      in: hhmm,
      out: `${String(Math.floor(outMin / 60)).padStart(2, "0")}:${String(outMin % 60).padStart(2, "0")}`,
      status: status.status,
      lateMinutes: status.lateMinutes,
      distance: randomInt(9, 85),
      accuracy: randomInt(12, 38),
      site: EMPLOYEE.site.name,
      source: "app",
    });
  }
  return out;
}

function ensureStore() {
  let store = loadStore();
  if (store && Array.isArray(store.records)) return store;

  const now = getParts();
  const current = seedMonth(now.year, now.month, Math.max(now.day - 1, 0));
  const prev = new Date(Date.UTC(now.year, now.month - 2, 1, 5));
  const prevSeed = seedMonth(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 28);

  store = { v: 1, records: [...prevSeed, ...current] };
  saveStore(store);
  return store;
}

/* ---------------------------- request ---------------------------- */

// Token sesi disimpan di memori (bukan localStorage) dan dipakai otomatis
// untuk semua request yang butuh login. Salinan awalnya diambil dari
// localStorage oleh restoreSession() saat halaman dibuka.
let sessionToken = null;

// Dipanggil app.js saat token kedaluwarsa/ditolak server (401) supaya
// kembali ke layar login dengan pesan yang jelas.
let onUnauthorized = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorized = typeof fn === "function" ? fn : null;
}

/** Error untuk fitur yang tidak tersedia di mode demo. */
function demoError(feature) {
  const err = new Error(
    `Mode demo tidak menyimpan ${feature}. Matikan DEMO_MODE untuk mencobanya.`
  );
  err.code = "DEMO";
  return err;
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = {};
  const isForm = body instanceof FormData;
  if (body && !isForm) headers["Content-Type"] = "application/json";
  if (auth && sessionToken) headers.Authorization = `Bearer ${sessionToken}`;

  const res = await fetch(`${CFG.API_BASE_URL}${path}`, {
    method,
    headers,
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* respons tanpa body */
  }

  if (!res.ok) {
    const err = new Error(data?.message || `Permintaan gagal (${res.status})`);
    err.status = res.status;
    err.code = data?.code;

    // Token tidak berlaku lagi: buang sesi lama dan beri tahu app.js.
    if (res.status === 401 && auth && sessionToken) {
      sessionToken = null;
      clearSession();
      if (onUnauthorized) onUnauthorized(err);
    }

    throw err;
  }
  return data;
}

/* ------------------------------ API ------------------------------ */

/**
 * Cari zona absensi yang cocok dari koordinat, dipakai mode demo supaya
 * perilakunya sama dengan server: zona terdekat + zona yang benar-benar
 * berisi titik tersebut.
 */
function matchZone(lat, lng) {
  const zones = EMPLOYEE.site.zones || [];
  const measured = zones
    .map((zone) => ({ ...zone, distance: distanceMeters({ lat, lng }, zone) }))
    .sort((a, b) => a.distance - b.distance);

  return {
    nearest: measured[0] || null,
    matched: measured.find((zone) => zone.distance <= zone.radius) || null,
  };
}

export const api = {
  demo: DEMO,
  employeeTemplate: EMPLOYEE,

  async login(nip, pin) {
    if (!DEMO) {
      const data = await request("/auth/login", {
        method: "POST",
        body: { nip, pin },
        auth: false,
      });
      sessionToken = data.token;
      saveSession(data.token, data.employee);
      return data;
    }
    await delay(650);
    if (nip === "1001" && pin === "1234") {
      sessionToken = "demo-token";
      saveSession("demo-token", { ...EMPLOYEE });
      return { token: "demo-token", employee: { ...EMPLOYEE } };
    }
    const err = new Error("NIP atau PIN salah. Coba lagi.");
    err.code = "INVALID_CREDENTIALS";
    throw err;
  },

  async logout() {
    try {
      if (!DEMO) return await request("/auth/logout", { method: "POST" });
      await delay(150);
      return { ok: true };
    } finally {
      sessionToken = null;
      clearSession();
    }
  },

  /**
   * Baca sesi tersimpan tanpa menyentuh server (sinkron, untuk boot cepat).
   * Mengembalikan { token, employee } atau null.
   */
  peekSession() {
    const saved = loadSession();
    return saved ? { token: saved.token, employee: saved.employee } : null;
  },

  /**
   * Pulihkan sesi dari localStorage saat halaman di-refresh.
   * Mengembalikan { token, employee } bila ada sesi tersimpan, lalu
   * memvalidasinya ke server (GET /attendance/today):
   *   - 200        -> sesi masih berlaku
   *   - 401        -> token kedaluwarsa, sesi dibuang -> null
   *   - error lain -> jaringan bermasalah, pakai sesi lokal dulu -> sesi
   * Token lama dipertahankan supaya request berikutnya tetap punya
   * Authorization; batal validasi hanya terjadi bila server menolaknya.
   */
  async restoreSession() {
    const saved = loadSession();
    if (!saved) return null;

    sessionToken = saved.token;
    if (DEMO) return { token: saved.token, employee: saved.employee };

    try {
      await request("/attendance/today");
      return { token: saved.token, employee: saved.employee };
    } catch (err) {
      if (err.status === 401) return null; // sudah dibersihkan di request()
      // Jaringan/server bermasalah: jangan buang sesi, biarkan app.js
      // memakai data tersimpan dan mencoba lagi nanti.
      return { token: saved.token, employee: saved.employee };
    }
  },

  async serverTime() {
    if (DEMO) return Date.now();
    const data = await request("/time", { auth: false });
    return Number(data.now);
  },

  /**
   * Verifikasi lokasi di server. Server yang menentukan inside/outside.
   * Simulasi luar radius hanya aktif di DEMO_MODE.
   */
  async locationCheck({ lat, lng, accuracy, simulateOutside = false }) {
    if (!DEMO) {
      return request("/attendance/location-check", {
        method: "POST",
        body: { lat, lng, accuracy },
      });
    }

    await delay(850);

    const { nearest, matched } = matchZone(lat, lng);

    if (simulateOutside || !matched) {
      return {
        inside: false,
        distance: nearest ? nearest.distance : 428,
        site: EMPLOYEE.site,
        zone: null,
        nearest,
        token: null,
        expiresAt: null,
      };
    }

    return {
      inside: true,
      distance: matched.distance,
      site: EMPLOYEE.site,
      zone: { ...matched },
      nearest,
      token: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      expiresAt: Date.now() + CFG.LOCATION_TOKEN_TTL_SECONDS * 1000,
      coords: { lat, lng, accuracy },
    };
  },

  async punch({ type, token, blob, coords }) {
    if (!DEMO) {
      const form = new FormData();
      form.append("type", type);
      form.append("token", token);
      form.append("lat", String(coords.lat));
      form.append("lng", String(coords.lng));
      form.append("accuracy", String(coords.accuracy));
      if (blob) form.append("photo", blob, "selfie.jpg");
      return request("/attendance/punch", { method: "POST", body: form });
    }

    await delay(1150);

    const store = ensureStore();
    const today = dateKey();
    const hm = fmtHM();
    let record = store.records.find((r) => r.date === today);

    const point = { lat: coords?.lat ?? CFG.SITE.lat, lng: coords?.lng ?? CFG.SITE.lng };
    const { matched } = matchZone(point.lat, point.lng);
    const distance = matched ? matched.distance : 20;

    const base = {
      id: `rec-${today}`,
      date: today,
      in: null,
      out: null,
      distance,
      accuracy: Math.round(coords?.accuracy || 24),
      site: EMPLOYEE.site.name,
      zone: matched ? matched.name : null,
      source: "app",
      status: "tepat",
      lateMinutes: 0,
    };

    // Aturan: absen masuk memakai jam paling awal, absen pulang paling akhir.
    if (type === "in") {
      record = record || { ...base };
      if (!record.in || toMinutes(hm) < toMinutes(record.in)) record.in = hm;
      const status = computeStatus(record.in);
      record.status = status.status;
      record.lateMinutes = status.lateMinutes;
      record.distance = distance;
      record.zone = matched ? matched.name : null;
      record.accuracy = Math.round(coords?.accuracy || 24);
      if (!store.records.includes(record)) store.records.push(record);
    } else {
      record = record || { ...base };
      if (!record.out || toMinutes(hm) > toMinutes(record.out)) record.out = hm;
      record.distance = distance;
      record.zone = matched ? matched.name : null;
      record.accuracy = Math.round(coords?.accuracy || 24);
      if (!record.in) {
        record.status = "tepat";
        record.lateMinutes = 0;
      }
      if (!store.records.includes(record)) store.records.push(record);
    }

    saveStore(store);
    return { record: { ...record }, time: hm, type };
  },

  async today() {
    if (!DEMO) return request("/attendance/today");
    const store = ensureStore();
    const rec = store.records.find((r) => r.date === dateKey());
    return rec ? { ...rec } : null;
  },

  async history(month) {
    if (!DEMO) {
      return request(`/attendance/history?month=${encodeURIComponent(month)}`);
    }
    await delay(350);
    const store = ensureStore();
    return store.records
      .filter((r) => r.date.startsWith(month))
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((r) => ({ ...r }));
  },

  /* ----------------------------- pengajuan ----------------------------- */

  /** Buat pengajuan absensi/cuti (nyata; mode demo tidak menyimpan). */
  async createSubmission(payload) {
    if (DEMO) throw demoError("pengajuan");
    return request("/submissions", { method: "POST", body: payload });
  },

  /** Daftar pengajuan milik sendiri (terbaru dulu). */
  async submissions({ status = "", kind = "" } = {}) {
    if (DEMO) throw demoError("pengajuan");
    const qs = new URLSearchParams();
    if (status) qs.set("status", status);
    if (kind) qs.set("kind", kind);
    const suffix = qs.toString();
    return request(`/submissions${suffix ? `?${suffix}` : ""}`);
  },

  /** Batalkan pengajuan yang masih menunggu. */
  async cancelSubmission(id) {
    if (DEMO) throw demoError("pengajuan");
    return request(`/submissions/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    });
  },

  resetDemo() {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* noop */
    }
  },
};

export { EMPLOYEE };
