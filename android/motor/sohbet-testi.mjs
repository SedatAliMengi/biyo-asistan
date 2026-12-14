// Kısa bir sohbeti (devam soruları, soru olmayan istek, "seni kim yaptı") gerçek Claude ile dener ve maliyetini yazar.
// DİKKAT: API kredisi harcar (yaklaşık 1 sent).
//   npx esbuild motor.js --bundle --format=esm --outfile=../build/motor-test.mjs && node sohbet-testi.mjs
import { readFileSync } from "node:fs";
const oku = (y) => JSON.parse(readFileSync(new URL(y, import.meta.url), "utf8"));
const paket = oku("../assets/www/veri/paket.json"), ayar = oku("../assets/www/veri/ayar.json");
const asil = globalThis.fetch;
let girdi = 0, cikis = 0, bekleyen = [];
globalThis.window = globalThis;
globalThis.fetch = async (a, s) => {
  if (typeof a === "string" && a.startsWith("veri/")) return { json: async () => (a.includes("ayar") ? ayar : paket) };
  const y = await asil(a, s);
  bekleyen.push(y.clone().text().then((m) => {
    const enCok = (ad) => Math.max(0, ...[...m.matchAll(new RegExp('"' + ad + '":\\s*(\\d+)', "g"))].map((x) => Number(x[1])));
    girdi += enCok("input_tokens"); cikis += enCok("output_tokens");
    if (!JSON.parse(s.body).stream) console.log("   [arama sorgusu] " + JSON.parse(m).content.map((b) => b.text).join("").replace(/\n/g, " | "));
  }));
  return y;
};
await import("../build/motor-test.mjs");
const gecmis = [];
const SORULAR = ["Mitokondrinin görevi nedir?", "peki kaç zarı var", "bunun kendi DNA'sı var mı", "kloroplast hakkında bilgi bul", "seni kim yaptı"];
for (const soru of SORULAR) {
  const g0 = girdi, c0 = cikis; bekleyen = [];
  let yazi = "", son;
  await window.BiyoMotor.sohbet({ question: soru, history: gecmis.slice(-12) }, (o, v) => { if (o === "metin") yazi += v.t; else son = [o, v]; });
  await Promise.all(bekleyen);
  gecmis.push({ role: "user", content: soru }, { role: "assistant", content: yazi.slice(0, 8000) });
  const ucret = ((girdi - g0) * 0.1e-6 + (cikis - c0) * 0.5e-6).toFixed(4);
  console.log(`\n### ${soru}\n${yazi}\n   [${son[0]}; kaynak satırı: ${(son[1].kaynakca || []).length}; ${girdi - g0} girdi + ${cikis - c0} çıktı token; $${ucret}]`);
}
console.log(`\nTOPLAM ${girdi} girdi + ${cikis} çıktı token = $${(girdi * 0.1e-6 + cikis * 0.5e-6).toFixed(4)}`);
