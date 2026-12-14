// Motorun "bulunamadı -> geniş aramayla ikinci deneme" mantığını Claude'a gitmeden sınar.
//   npx esbuild motor.js --bundle --format=esm --alias:@anthropic-ai/sdk=./sahte-sdk.js --outfile=../build/motor-sina.mjs && node sina.mjs
import { readFileSync } from "node:fs";
const veri = (ad) => JSON.parse(readFileSync(new URL(`../assets/www/veri/${ad}`, import.meta.url), "utf8"));
const paket = veri("paket.json");
// resmi cevap akışı için uydurma bir çıkmış soru (gerçek veri olmasa da sınama çalışsın)
paket.osym = [
  { sinav: "AYT", yil: 2019, no: 31, soru: "Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili hangisi doğrudur?",
    siklar: { A: "Substrattır", B: "Koenzimdir", C: "Aktif bölgeye bağlanabilir", D: "Vitamindir", E: "Hormondur" }, dogru: "C" },
  { sinav: "AYT", yil: 2019, no: 32, soru: "Mitoz bölünmede kromozom sayısı ile ilgili hangisi doğrudur?",
    siklar: { A: "Yarıya iner", B: "Değişmez", C: "İki katına çıkar", D: "Dört katına çıkar", E: "Sıfırlanır" }, dogru: "B" },
];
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

// ---- ÖSYM çıkmış sorusu: sınav etiketi varsa resmi cevap adayları Claude'a gider, kaynak satırına ÖSYM yazılır
const RESMI = "ÖSYM'nin resmi cevap anahtarına göre doğru cevap: C. [R1] İnhibitörler aktif bölgeye bağlanır [1].";
globalThis.SORGU = "enzim inhibitör aktivite\nSINAV: 2019 AYT\nMETIN: Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili hangisi doğrudur?";
await dene("etiketli çıkmış soru -> resmi cevap adayı gider, ÖSYM kaynak satırı eklenir", [RESMI],
  (d) => /<aday no="1" sinav="2019 AYT" soru_no="31" resmi_cevap="C">/.test(globalThis.SON_ISTEK) && d.kaynak === 2 && d.cagri.length === 1);
globalThis.SORGU = "enzim inhibitör aktivite\nSINAV: 2012 LYS\nMETIN: Enzimlerin çalışmasını durduran maddeler";
await dene("2015 öncesi etiket -> resmi cevap aranmaz", ["İnhibitörler enzimi durdurur [1]."],
  (d) => !globalThis.SON_ISTEK.includes("<resmi_cevaplar>") && d.kaynak === 1);
globalThis.SORGU = "enzim inhibitör aktivite";
await dene("etiket yok -> resmi cevap aranmaz", ["İnhibitörler enzimi durdurur [1]."],
  (d) => !globalThis.SON_ISTEK.includes("<resmi_cevaplar>"));

// ---- "seni kim yaptı": Claude'a gitmeden sabit cevap
for (const s of ["Seni kim yaptı?", "seni kim geliştirdi", "SENİ KİM PROGRAMLADI", "yapımcın kim?", "Bu uygulamayı kim yaptı", "who made you"]) {
  globalThis.SENARYO = []; globalThis.CAGRI = [];
  let yazi = "";
  await window.BiyoMotor.sohbet({ question: s, history: [] }, (o, v) => { if (o === "metin") yazi += v.t; });
  const tamam = yazi === "Beni yapan ustam Sedat kendisi efsane bir yazılımcıdır :)" && globalThis.CAGRI.length === 0;
  if (!tamam) hata++;
  console.log(tamam ? "GEÇTİ " : "KALDI ", "kim yaptı:", s);
}
globalThis.SORGU = "enzim inhibitör aktivite";
await dene("biyoloji sorusu 'kim yaptı' sayılmaz (ör. 'aşıyı kim buldu' değil, normal soru)", ["İnhibitörler enzimi durdurur [1]."],
  (d) => d.cagri.length === 1 && d.yazi.startsWith("İnhibitörler"));
process.exit(hata ? 1 : 0);
