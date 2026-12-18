// Motorun akışını Claude'a gitmeden (ücretsiz) sınar: geniş arama, internet yedeği, çıkmış soru eşleştirmesi, alt sorgular.
//   npx esbuild motor.js --bundle --format=esm --alias:@anthropic-ai/sdk=./sahte-sdk.js --outfile=../build/motor-sina.mjs && node sina.mjs
import { readFileSync } from "node:fs";
const veri = (ad) => JSON.parse(readFileSync(new URL(`../assets/www/veri/${ad}`, import.meta.url), "utf8"));
const paket = veri("paket.json");
// resmi cevap akışı için uydurma çıkmış sorular (gerçek veri olmasa da sınama çalışsın)
paket.osym = [
  { sinav: "AYT", yil: 2019, no: 31, soru: "Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili aşağıdaki ifadelerden hangisi doğrudur?",
    siklar: { A: "Substrattır", B: "Koenzimdir", C: "Aktif bölgeye bağlanabilir", D: "Vitamindir", E: "Hormondur" }, dogru: "C",
    kaynak: "https://dokuman.osym.gov.tr/ornek.pdf" },
  { sinav: "AYT", yil: 2019, no: 32, soru: "Mitoz bölünmede kromozom sayısı ile ilgili hangisi doğrudur?",
    siklar: { A: "Yarıya iner", B: "Değişmez", C: "İki katına çıkar", D: "Dört katına çıkar", E: "Sıfırlanır" }, dogru: "B", kaynak: "" },
];
paket.web = { max: 2 };
globalThis.window = globalThis;
globalThis.fetch = async (yol) => ({ json: async () => (yol.includes("ayar") ? { anahtar: "sahte", deneme: false } : paket) });
await import("../build/motor-sina.mjs");

const YOK = "Bu bilgi kaynaklarda bulunamadı. Yalnızca biyoloji kaynaklarından yardımcı olabilirim.";
const SORU = "Enzimin çalışmasını durduran maddeler nelerdir?";
let hata = 0;
async function dene(ad, senaryo, bekle, soru = SORU) {
  globalThis.SENARYO = [...senaryo];
  globalThis.CAGRI = [];
  globalThis.WEB_CAGRI = [];
  let yazi = "", son = null;
  const durum = [];
  await window.BiyoMotor.sohbet({ question: soru, history: [] },
    (olay, v) => { if (olay === "metin") yazi += v.t; else if (olay === "durum") durum.push(v.t); else son = { olay, v }; });
  const d = { yazi, cagri: globalThis.CAGRI, web: globalThis.WEB_CAGRI, durum, olay: son.olay,
    liste: son.v.kaynakca || [], kaynak: son.v.kaynakca ? son.v.kaynakca.length : -1, kalan: globalThis.SENARYO.length };
  let tamam = false;
  try { tamam = !!bekle(d) && d.kalan === 0; } catch (e) { console.log(e); }
  if (!tamam) hata++;
  console.log(tamam ? "GEÇTİ " : "KALDI ", ad, tamam ? "" : JSON.stringify({ ...d, yazi: yazi.slice(0, 60), liste: d.liste.map((x) => x.kitap) }));
}
const k = paket.top_k;
const WEB = { metin: "Bu cevap kitaplardan değil, internetten derlendi. Alyuvarlar çekirdeksizdir.",
  alinti: [{ type: "web_search_result_location", url: "https://www.ornek.edu.tr/konu", title: "Örnek Üniversitesi" }] };

// ---- kitaplardan cevap, geniş arama
globalThis.SORGU = "enzim inhibitör aktivite";
await dene("normal cevap tek denemede, eksiksiz yazılır", ["İnhibitörler enzimi durdurur [1]. Devamı da var [2]."],
  (d) => d.yazi === "İnhibitörler enzimi durdurur [1]. Devamı da var [2]." && d.cagri.join() === `${k}` && d.kaynak > 0 && !d.web[0]);
await dene("bulunamadı -> geniş arama bulur; ilk cümle ekrana yazılmaz", [YOK, "Geniş aramada bulundu [15]."],
  (d) => d.yazi === "Geniş aramada bulundu [15]." && d.cagri.join() === `${k},${2 * k}` && d.kaynak === 1 && d.durum.length === 1);
await dene("kalın yazılmış 'bulunamadı' da tanınır", ["**" + YOK + "**", "Geniş aramada bulundu [3]."], (d) => d.yazi === "Geniş aramada bulundu [3].");
await dene("EKSİK (bir öncül kaynakta yok) -> geniş arama, sonra internet; EKSİK ekrana yazılmaz", ["EKSİK", "**EKSİK**", WEB],
  (d) => d.yazi === WEB.metin && d.web.join() === "false,false,true");
paket.web = null;
await dene("internet kapalıyken EKSİK -> eldeki bilgiyle çözmesi istenir", ["EKSİK", "EKSİK", "**Doğru cevap: B** [1]"],
  (d) => d.yazi === "**Doğru cevap: B** [1]" && d.cagri.join() === `${k},${2 * k},${k}` && globalThis.SON_ISTEK.includes("EKSİK yazma"));
paket.web = { max: 2 };
await dene("çok kısa cevap kaybolmaz", ["Evet [1]."], (d) => d.yazi === "Evet [1]." && d.cagri.length === 1);

// ---- internet yedeği
await dene("iki denemede de yok -> internetten aranır; 'bulunamadı' yazılmaz, bağlantı kaynak olarak eklenir", [YOK, YOK, WEB],
  (d) => d.yazi === WEB.metin && d.cagri.join() === `${k},${2 * k},${k}` && d.web.join() === "false,false,true" &&
    d.kaynak === 1 && d.liste[0].baglanti === "https://www.ornek.edu.tr/konu" && d.liste[0].kitap === "İnternet: Örnek Üniversitesi" &&
    d.liste[0].yayin === "ornek.edu.tr" && d.durum.length === 2);
await dene("aramadan önce yazılan metin ekrana gitmez", [YOK, YOK, { ...WEB, once: "Şimdi internette arıyorum. " }],
  (d) => d.yazi === WEB.metin);
await dene("alıntı yoksa ilk arama sonuçları bağlantı olur; kitaptan [n] varsa o da listelenir", [YOK, YOK, { metin: "İnternetten derlendi. Kitapta da var [1].", alinti: [] }],
  (d) => d.kaynak === 3 && d.liste[0].gorsel !== undefined && !d.liste[0].baglanti && d.liste[1].baglanti && d.liste[2].baglanti === "https://baska.org/sayfa");
await dene("model arama yapmadan cevap verirse metin yine yazılır", [YOK, YOK, { metin: "Yalnızca biyoloji konusunda yardımcı olabilirim.", ara: false }],
  (d) => d.yazi === "Yalnızca biyoloji konusunda yardımcı olabilirim." && d.kaynak === 0);
await dene("kullanıcı 'internetten bak' derse doğrudan internete gidilir", [WEB],
  (d) => d.yazi === WEB.metin && d.cagri.join() === `${k}` && d.web.join() === "true", "Alyuvarların çekirdeği var mı? İnternetten bak.");
globalThis.SORGU = "KONU DIŞI";
await dene("konu dışı soru -> arama da internet de yok", [YOK], (d) => d.yazi === YOK && d.cagri.join() === "0" && !d.web[0]);
globalThis.SORGU = "enzim inhibitör aktivite";
paket.web = null;
await dene("internet kapalıyken: iki denemede de yok -> bulunamadı cümlesi bir kez yazılır", [YOK, YOK],
  (d) => d.yazi === YOK && d.cagri.length === 2 && d.kaynak === 0);
paket.web = { max: 2 };

// ---- alt sorgular: çok konulu soruda her kavram ayrı aranır
{
  const duz = await window.BiyoMotor.araCok("mitokondri oksijenli solunum", [], k);
  const cok = await window.BiyoMotor.araCok("mitokondri oksijenli solunum", ["kloroplast tilakoit klorofil", "ribozom protein sentezi"], k);
  const tek = await window.BiyoMotor.ara("mitokondri oksijenli solunum", k);
  const alt1 = await window.BiyoMotor.ara("kloroplast tilakoit klorofil", 2), alt2 = await window.BiyoMotor.ara("ribozom protein sentezi", 2);
  const tamam = duz.every((p, i) => p === tek[i]) && cok.length === k && new Set(cok).size === k &&
    tek.slice(0, Math.ceil(k * 0.6)).every((p) => cok.includes(p)) && cok.includes(alt1[0]) && cok.includes(alt2[0]);
  if (!tamam) hata++;
  console.log(tamam ? "GEÇTİ " : "KALDI ", "alt sorgu yoksa arama aynı; varsa ana sorgunun ilk %60'ı korunur ve her alt konudan parça gelir");
}
globalThis.SORGU = "mitokondri oksijenli solunum\nALT: kloroplast tilakoit klorofil\nALT: ribozom protein sentezi";
await dene("ALT satırları sorgudan ayrılır, arama yine top_k parça gönderir", ["Cevap [1]."], (d) => d.cagri.join() === `${k}`);

// ---- ÖSYM çıkmış sorusu
const RESMI = "Bu soru ÖSYM'nin 2019 AYT sınavında çıkmıştır (soru 31). Resmi cevap anahtarına göre doğru cevap: C. [R1] İnhibitörler aktif bölgeye bağlanır [1].";
const ADAY = /<aday no="1" sinav="2019 AYT" soru_no="31" resmi_cevap="C">/;
globalThis.SORGU = "enzim inhibitör aktivite\nMETIN: Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili aşağıdaki ifadelerden hangisi doğrudur?\nSINAV: 2019 AYT";
await dene("etiketli çıkmış soru -> resmi aday gider; kaynak satırında ÖSYM ve kitapçık bağlantısı olur", [RESMI],
  (d) => ADAY.test(globalThis.SON_ISTEK) && globalThis.SON_ISTEK.includes("<sinav_etiketi>2019 AYT</sinav_etiketi>") && d.kaynak === 2 &&
    d.liste[0].baglanti === "https://dokuman.osym.gov.tr/ornek.pdf" && d.liste[0].dugme === "Kitapçığı aç" && d.cagri.length === 1 && !d.web[0]);
globalThis.SORGU = "enzim inhibitör aktivite\nMETIN: Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili aşağıdaki ifadelerden hangisi doğrudur?";
await dene("etiket olmadan da aynı soru tanınır (fotoğraf: METIN satırı)", [RESMI],
  (d) => ADAY.test(globalThis.SON_ISTEK) && !globalThis.SON_ISTEK.includes("<sinav_etiketi>") && d.kaynak === 2, "bunu çözer misin");
globalThis.SORGU = "enzim inhibitör aktivite";
await dene("etiket olmadan da aynı soru tanınır (yazarak sorma)", [RESMI], (d) => ADAY.test(globalThis.SON_ISTEK),
  "Enzimlerin çalışmasını durduran inhibitör maddelerle ilgili aşağıdaki ifadelerden hangisi doğrudur? A) Substrattır B) Koenzimdir C) Aktif bölgeye bağlanabilir D) Vitamindir E) Hormondur");
await dene("benzer konulu ama farklı soru çıkmış soru sayılmaz", ["İnhibitörler enzimi durdurur [1]."],
  (d) => !globalThis.SON_ISTEK.includes("<resmi_cevaplar>") && d.kaynak === 1);
globalThis.SORGU = "enzim inhibitör aktivite\nMETIN: Enzimlerin çalışmasını durduran maddeler\nSINAV: 2012 LYS";
await dene("2015 öncesi etiket -> resmi kayıt yok, doğrudan internetten doğrulama", [WEB],
  (d) => !globalThis.SON_ISTEK.includes("<resmi_cevaplar>") && globalThis.SON_ISTEK.includes("<sinav_etiketi>2012 LYS</sinav_etiketi>") &&
    d.web.join() === "true" && d.yazi === WEB.metin);

// ---- "seni kim yaptı": Claude'a gitmeden sabit cevap
for (const s of ["Seni kim yaptı?", "seni kim geliştirdi", "SENİ KİM PROGRAMLADI", "yapımcın kim?", "Bu uygulamayı kim yaptı", "who made you"]) {
  globalThis.SENARYO = []; globalThis.CAGRI = [];
  let yazi = "";
  await window.BiyoMotor.sohbet({ question: s, history: [] }, (o, v) => { if (o === "metin") yazi += v.t; });
  const tamam = yazi === "Beni yapan ustam Sedat kendisi efsane bir yazılımcıdır :)" && globalThis.CAGRI.length === 0;
  if (!tamam) hata++;
  console.log(tamam ? "GEÇTİ " : "KALDI ", "kim yaptı:", s);
}
console.log(hata ? `\n${hata} SINAMA KALDI` : "\nhepsi geçti");
process.exit(hata ? 1 : 0);
