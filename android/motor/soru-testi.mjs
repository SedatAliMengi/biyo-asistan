// Soru bankası testi: data/test/sorular.json içindeki soruları tabletteki motorun aynısına (gerçek Claude) sorar.
// DİKKAT: API kredisi harcar (soru başına yaklaşık 0,2 sent). Cevaplanmış sorular atlanır, tekrar çalıştırmak para yakmaz.
//   npx esbuild motor.js --bundle --format=esm --outfile=../build/motor-test.mjs && node soru-testi.mjs [en fazla kaç soru]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const kok = new URL("../../", import.meta.url);
const oku = (yol) => JSON.parse(readFileSync(new URL(yol, kok), "utf8"));
const paket = oku("android/assets/www/veri/paket.json");
const ayar = oku("android/assets/www/veri/ayar.json");
if (ayar.deneme || !ayar.anahtar) { console.error("paket deneme modunda ya da anahtar yok"); process.exit(1); }

const sorular = oku("data/test/sorular.json");
const cikti = new URL("data/test/cevaplar.json", kok);
const cevaplar = existsSync(cikti) ? JSON.parse(readFileSync(cikti, "utf8")) : {};
const sinir = Number(process.argv[2]) || sorular.length;

// Claude'a giden istekleri izle: hangi kaynaklar gönderildi, kaç token harcandı
let kayit;
const asil = globalThis.fetch;
globalThis.window = globalThis;
globalThis.fetch = async (adres, secenek) => {
  if (typeof adres === "string" && adres.startsWith("veri/")) {
    return { json: async () => (adres.includes("ayar") ? ayar : paket) };
  }
  const govde = JSON.parse(secenek.body);
  const yanit = await asil(adres, secenek);
  const kopya = yanit.clone();
  const is = kopya.text().then((metin) => {
    const enCok = (ad) => Math.max(0, ...[...metin.matchAll(new RegExp(`"${ad}":\\s*(\\d+)`, "g"))].map((m) => Number(m[1])));
    benim.token.push([enCok("input_tokens"), enCok("output_tokens")]);
  }).catch(() => {});
  const benim = kayit;
  kayit.bekleyen.push(is);
  const son = govde.messages[govde.messages.length - 1].content;
  const metin = typeof son === "string" ? son : "";
  if (govde.stream) kayit.kaynaklar = metin.slice(0, metin.lastIndexOf("</kaynaklar>") + 12);
  else kayit.arama = true;
  kayit.istek++;
  return yanit;
};
await import("../build/motor-test.mjs");

let ardisikHata = 0, yapilan = 0;
for (const s of sorular) {
  if (cevaplar[s.no] || yapilan >= sinir) continue;
  const siklar = Object.entries(s.siklar).map(([h, m]) => `${h}) ${m}`).join("\n");
  const soru = `${s.soru}\n${siklar}\n\nDoğru şık hangisi? Kısaca açıkla.`;
  kayit = { istek: 0, token: [], bekleyen: [], kaynaklar: "" };
  const benim = kayit;
  let yazi = "", son = null;
  const t0 = Date.now();
  await window.BiyoMotor.sohbet({ question: soru, history: [] },
    (olay, v) => { if (olay === "metin") yazi += v.t; else son = { olay, v }; });
  await Promise.all(benim.bekleyen);
  yapilan++;
  if (!son || son.olay === "hata") {
    console.log(`${s.no}: HATA ${son ? son.v.mesaj : "olay yok"}`);
    if (++ardisikHata >= 3) { console.error("art arda 3 hata, duruyorum"); break; }
    continue;
  }
  ardisikHata = 0;
  cevaplar[s.no] = {
    cevap: yazi, kaynakca: son.v.kaynakca, istek: benim.istek, ikinciDeneme: benim.istek > 2,
    token: benim.token, sure: (Date.now() - t0) / 1000, kaynaklar: benim.kaynaklar,
  };
  writeFileSync(cikti, JSON.stringify(cevaplar, null, 1));
  console.log(`${s.no}: ${benim.istek} istek, ${((Date.now() - t0) / 1000).toFixed(1)} sn, ${yazi.slice(0, 70).replace(/\n/g, " ")}`);
}
let girdi = 0, cikis = 0;
for (const c of Object.values(cevaplar)) for (const [g, o] of c.token) { girdi += g; cikis += o; }
console.log(`toplam ${Object.keys(cevaplar).length} cevap, ${girdi} girdi + ${cikis} çıktı token, yaklaşık $${(girdi * 0.1e-6 + cikis * 0.5e-6).toFixed(3)}`);
