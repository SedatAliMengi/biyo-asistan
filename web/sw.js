// Ana ekrana eklenebilmesi için gereken en küçük servis çalışanı.
// Bilerek önbellek tutmaz: cevaplar ve kitap sayfaları her zaman sunucudan gelir.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
