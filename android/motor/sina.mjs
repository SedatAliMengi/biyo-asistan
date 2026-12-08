// Motorun "bulunamadı -> geniş aramayla ikinci deneme" mantığını Claude'a gitmeden sınar.
//   npx esbuild motor.js --bundle --format=esm --alias:@anthropic-ai/sdk=./sahte-sdk.js --outfile=../build/motor-sina.mjs && node sina.mjs
import { readFileSync } from "node:fs";
const veri = (ad) => JSON.parse(readFileSync(new URL(`../assets/www/veri/${ad}`, import.meta.url), "utf8"));
const paket = veri("paket.json");
globalThis.window = globalThis;
globalThis.fetch = async (yol) => ({ json: async () => (yol.includes("ayar") ? { anahtar: "sahte", deneme: false } : paket) });
await import("../build/motor-sina.mjs");

const YOK = "Bu bilgi kaynaklarda bulunamadı. Yalnızca biyoloji kaynaklarından yardımcı olabilirim.";
let hata = 0;
async function dene(ad, senaryo, bekle) {
  globalThis.SENARYO = [...senaryo];
  globalThis.CAGRI = [];
  let yazi = "", son = null;
  await window.BiyoMotor.sohbet({ question: "Enzimin çalışmasını durduran maddeler nelerdir?", history: [] },
    (olay, v) => { if (olay === "metin") yazi += v.t; else son = { olay, v }; });
  const durum = { yazi, cagri: globalThis.CAGRI, kaynak: son.v.kaynakca ? son.v.kaynakca.length : -1 };
  const tamam = bekle(durum);
  if (!tamam) hata++;
  console.log(tamam ? "GEÇTİ " : "KALDI ", ad, JSON.stringify({ ...durum, yazi: yazi.slice(0, 50) }));
}
const k = paket.top_k;
await dene("normal cevap tek denemede, eksiksiz yazılır", ["İnhibitörler enzimi durdurur [1]. Devamı da var [2]."],
  (d) => d.yazi === "İnhibitörler enzimi durdurur [1]. Devamı da var [2]." && d.cagri.length === 1 && d.cagri[0] === k && d.kaynak > 0);
await dene("bulunamadı -> geniş arama bulur; ilk cümle ekrana yazılmaz", [YOK, "Geniş aramada bulundu [15]."],
  (d) => d.yazi === "Geniş aramada bulundu [15]." && d.cagri.join() === `${k},${2 * k}` && d.kaynak === 1);
await dene("iki denemede de yok -> bulunamadı cümlesi bir kez yazılır", [YOK, YOK],
  (d) => d.yazi === YOK && d.cagri.length === 2 && d.kaynak === 0);
await dene("çok kısa cevap kaybolmaz", ["Evet [1]."], (d) => d.yazi === "Evet [1]." && d.cagri.length === 1);
process.exit(hata ? 1 : 0);
