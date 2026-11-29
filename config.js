/* =========================================================
   Konfigurasi aplikasi.
   File ini sengaja terpisah dari build supaya URL backend bisa
   diganti tanpa rebuild (mis. staging vs produksi).
   ========================================================= */

window.APP_CONFIG = {
  // Ganti ke URL backend saat sudah tersedia.
  API_BASE_URL: "http://localhost:5000/api",

  // true = pakai data & alur simulasi (default aman untuk GitHub Pages).
  // Uji backend lokal tanpa mengubah file: tambahkan ?demo=0 di URL.
  DEMO_MODE: true,

  TIMEZONE: "Asia/Jakarta",
  COMPANY_NAME: "PT Bintang Selatan Agung",

  SHIFT: {
    start: "08:00",
    end: "16:00",
    lateToleranceMinutes: 10,
  },

  LOCATION: {
    // Akurasi yang dianggap bagus (meter).
    targetAccuracy: 30,
    // Di atas ini, lokasi ditolak dan user diminta cari sinyal lebih baik.
    maxAccuracy: 60,
    timeoutMs: 15000,
  },

  // Titik kantor untuk peta di mode demo. Saat backend aktif, daftar zona
  // datang dari server (respons location-check), bukan dari sini.
  SITE: {
    name: "Kantor Pusat",
    lat: -2.965847527086366,
    lng: 104.70989501874661,
    zones: [
      {
        id: "zone-utama",
        name: "Gedung Utama",
        lat: -2.965847527086366,
        lng: 104.70989501874661,
        radius: 150,
      },
      {
        id: "zone-parkir",
        name: "Area Parkir",
        lat: -2.969,
        lng: 104.7105,
        radius: 80,
      },
    ],
  },

  // Umur token verifikasi lokasi (detik).
  LOCATION_TOKEN_TTL_SECONDS: 180,

  PHOTO: {
    maxWidth: 720,
    quality: 0.85,
  },
};

/* Override mode lewat URL, berguna untuk menguji backend tanpa mengubah file:
     ?demo=1  -> paksa mode simulasi
     ?demo=0  -> paksa mode API (butuh backend hidup di API_BASE_URL) */
(() => {
  const mode = new URLSearchParams(window.location.search).get("demo");
  if (mode === "1") window.APP_CONFIG.DEMO_MODE = true;
  if (mode === "0") window.APP_CONFIG.DEMO_MODE = false;
})();
