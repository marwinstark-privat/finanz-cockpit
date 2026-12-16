// Erst das Netz fragen, ohne Netz den letzten Stand nehmen. Datendateien bleiben dabei verschluesselt.
const SPEICHER = "finanz-cockpit-1";
const HUELLE = ["./", "index.html", "stil.css", "rechnen.js", "auswerten.js", "tresor.js", "app.js", "manifest.json", "icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(SPEICHER).then((c) => c.addAll(HUELLE)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("finanz-cockpit-") && n !== SPEICHER).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const adresse = new URL(e.request.url);
  // Adressen mit Zusatz (Rueckkehr von der Bank) nie speichern.
  if (e.request.method !== "GET" || adresse.origin !== location.origin || adresse.search) return;
  e.respondWith(fetch(e.request).then((antwort) => {
    if (antwort.ok) { const kopie = antwort.clone(); e.waitUntil(caches.open(SPEICHER).then((c) => c.put(e.request, kopie))); }
    return antwort;
  }).catch(async () => (await caches.match(e.request)) || Response.error()));
});
