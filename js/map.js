/* =========================================================
   Peta lokasi (Leaflet + OpenStreetMap).
   Satu master lokasi bisa punya banyak zona absensi; zona yang
   cocok ditampilkan hijau, sisanya biru putus-putus.
   ========================================================= */

let map = null;
let zoneLayers = [];
let userMarker = null;

export function initMap(el) {
  if (!window.L || !el) return null;
  if (map && map.getContainer() === el) return map;

  if (map) {
    map.remove();
    map = null;
  }

  map = window.L.map(el, {
    zoomControl: false,
    attributionControl: true,
    dragging: false,
    touchZoom: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    boxZoom: false,
    keyboard: false,
  });

  window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);

  return map;
}

function clearZones() {
  for (const layer of zoneLayers) layer.remove();
  zoneLayers = [];
}

/** Gambar semua zona absensi milik satu lokasi. */
function drawZones(site, { matchedId = null } = {}) {
  const zones = Array.isArray(site?.zones) ? site.zones : [];
  clearZones();

  for (const zone of zones) {
    if (typeof zone.lat !== "number" || typeof zone.lng !== "number") continue;
    const matched = zone.id === matchedId;

    const layer = window.L.circle([zone.lat, zone.lng], {
      radius: zone.radius,
      color: matched ? "#16a34a" : "#2563eb",
      weight: matched ? 2 : 1.25,
      fillColor: matched ? "#22c55e" : "#3b82f6",
      fillOpacity: matched ? 0.18 : 0.1,
      dashArray: matched ? null : "6 6",
    }).addTo(map);

    if (typeof window.L.tooltip === "function") {
      layer.bindTooltip(zone.name, {
        permanent: true,
        direction: "center",
        className: matched ? "zone-label zone-label-active" : "zone-label",
        opacity: 1,
      });
    }

    zoneLayers.push(layer);
  }

  return zones;
}

function zoneBounds(zones) {
  const bounds = window.L.latLngBounds([]);
  for (const zone of zones) {
    bounds.extend([zone.lat, zone.lng]);
    // Tambahkan perkiraan radius supaya seluruh lingkaran terlihat.
    bounds.extend([
      zone.lat + zone.radius / 111_320,
      zone.lng + zone.radius / (111_320 * Math.cos((zone.lat * Math.PI) / 180)),
    ]);
    bounds.extend([
      zone.lat - zone.radius / 111_320,
      zone.lng - zone.radius / (111_320 * Math.cos((zone.lat * Math.PI) / 180)),
    ]);
  }
  return bounds;
}

function fitTo(zones, user) {
  if (!map) return;
  const bounds = zoneBounds(zones);
  if (user) bounds.extend([user.lat, user.lng]);
  if (!bounds.isValid()) return;

  const fit = () => {
    if (!map) return;
    map.invalidateSize();
    map.fitBounds(bounds.pad(0.15), { maxZoom: 17, animate: false });
  };

  fit();
  // Peta bisa sempat berukuran 0 saat layar baru ditampilkan.
  setTimeout(fit, 90);
}

/** Tampilan awal: hanya zona kantor, belum ada posisi user. */
export function renderOffice(site) {
  const el = document.getElementById("home-map");
  const m = initMap(el);
  if (!m || !site) return false;

  const zones = drawZones(site);
  if (!zones.length) return false;

  if (userMarker) {
    userMarker.remove();
    userMarker = null;
  }

  fitTo(zones, null);
  return true;
}

/** Tampilan lengkap: semua zona + titik posisi user. */
export function renderLocation({ user, site, zone = null }) {
  const el = document.getElementById("home-map");
  const m = initMap(el);
  if (!m || !site || !user) return false;

  const zones = drawZones(site, { matchedId: zone?.id ?? null });
  if (!zones.length) return false;

  if (userMarker) userMarker.remove();

  const pin = window.L.divIcon({
    className: "user-pin",
    html: '<span class="user-pin-dot"></span>',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });

  userMarker = window.L.marker([user.lat, user.lng], {
    icon: pin,
    interactive: false,
    keyboard: false,
  }).addTo(m);

  fitTo(zones, user);
  return true;
}

export function resizeMap() {
  if (map) setTimeout(() => map.invalidateSize(), 40);
}
