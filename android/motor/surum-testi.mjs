// Seçilen soruları tabletteki motorun aynısına (gerçek Claude) sorar; internet aramasını ve maliyeti de kaydeder.
// DİKKAT: API kredisi harcar (kitaptan cevap yaklaşık 0,2-0,5 sent; internet araması olan cevap yaklaşık 1,5-3 sent).
//   npx esbuild motor.js --bundle --format=esm --outfile=../build/motor-test.mjs
//   node surum-testi.mjs 2,6,37            soru bankasından (data/test/sorular.json) numarayla
//   node surum-testi.mjs "@Serbest soru"   serbest soru (birden çok kez verilebilir)
//   WEB=0 node surum-testi.mjs 2,6         internet araması kapalı
// Cevaplar data/test/cevaplar-yeni.json içine yazılır; cevaplanmış olanlar atlanır.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const kok = new URL("../../", import.meta.url);
const oku = (yol) => JSON.parse(readFileSync(new URL(yol, kok), "utf8"));
const paket = oku("android/assets/www/veri/paket.json");
const ayar = oku("android/assets/www/veri/ayar.json");
if (ayar.deneme || !ayar.anahtar) { console.error("paket deneme modunda ya da anahtar yok"); process.exit(1); }
if (process.env.WEB === "0") paket.web = null;

const banka = oku("data/test/sorular.json");
const cikti = new URL("data/test/cevaplar-yeni.json", kok);
const cevaplar = existsSync(cikti) ? JSON.parse(readFileSync(cikti, "utf8")) : {};
const isler = [];
for (const a of process.argv.slice(2)) {
  if (a.startsWith("@")) { isler.push({ ad: a.slice(1, 40), soru: a.slice(1) }); continue; }
  for (const no of a.split(",").map(Number)) {
    const s = banka.find((x) => x.no === no);
    const siklar = Object.entries(s.siklar).map(([h, m]) => `${h}) ${m}`).join("\n");
    isler.push({ ad: `${no}${paket.web ? "" : "-kitap"}${process.env.EK || ""}`, soru: `${s.soru}\n${siklar}\n\nDoğru şık hangisi? Kısaca açıkla.`, dogru: s.dogru });
  }
}

let kayit;
const asil = globalThis.fetch;
globalThis.window = globalThis;
globalThis.fetch = async (adres, secenek) => {
  if (typeof adres === "string" && adres.startsWith("veri/")) return { json: async () => (adres.includes("ayar") ? ayar : paket) };
  const govde = JSON.parse(secenek.body), benim = kayit;
  const yanit = await asil(adres, secenek);
  benim.bekleyen.push(yanit.clone().text().then((metin) => {
    const enCok = (ad) => Math.max(0, ...[...metin.matchAll(new RegExp(`"${ad}":\\s*(\\d+)`, "g"))].map((m) => Number(m[1])));
    benim.girdi += enCok("input_tokens"); benim.cikis += enCok("output_tokens"); benim.arama += enCok("web_search_requests");
    if (!govde.stream) benim.sorgu = JSON.parse(metin).content.map((b) => b.text).join("");
    benim.aramalar.push(...[...metin.matchAll(/\\"query\\":\s*\\"([^"\\]+)/g)].map((m) => m[1]));
  }).catch(() => {}));
  benim.istek.push(govde.tools ? "web" : govde.stream ? "cevap" : "sorgu");
  return yanit;
};
await import("../build/motor-test.mjs");

let toplam = 0;
for (const is of isler) {
  if (cevaplar[is.ad]) { console.log(`${is.ad}: zaten cevaplanmış, atlandı`); continue; }
  kayit = { istek: [], girdi: 0, cikis: 0, arama: 0, bekleyen: [], sorgu: "", aramalar: [] };
  const benim = kayit, durum = [];
  let yazi = "", son = null;
  const t0 = Date.now();
  await window.BiyoMotor.sohbet({ question: is.soru, history: [] },
    (olay, v) => { if (olay === "metin") yazi += v.t; else if (olay === "durum") durum.push(v.t); else son = { olay, v }; });
  await Promise.all(benim.bekleyen);
  if (!son || son.olay === "hata") { console.log(`${is.ad}: HATA ${son ? son.v.mesaj : "olay yok"}`); break; }
  const ucret = benim.girdi * 0.1e-6 + benim.cikis * 0.5e-6 + benim.arama * 0.01;
  toplam += ucret;
  cevaplar[is.ad] = { soru: is.soru, dogru: is.dogru, cevap: yazi, kaynakca: son.v.kaynakca, istek: benim.istek, sorgu: benim.sorgu, durum,
    girdi: benim.girdi, cikis: benim.cikis, webArama: benim.arama, ucret, sure: (Date.now() - t0) / 1000 };
  writeFileSync(cikti, JSON.stringify(cevaplar, null, 1));
  const m = /Doğru cevap[^A-E]{0,12}([A-E])\b/.exec(yazi);
  console.log(`\n### ${is.ad} | istekler: ${benim.istek.join(" > ")} | ${benim.girdi}+${benim.cikis} token, ${benim.arama} web araması, $${ucret.toFixed(4)}, ${((Date.now() - t0) / 1000).toFixed(1)} sn` +
    (is.dogru ? ` | anahtar ${is.dogru}, model ${m ? m[1] : "-"} ${m && m[1] === is.dogru ? "DOĞRU" : "YANLIŞ/YOK"}` : ""));
  console.log(`   sorgu: ${benim.sorgu.replace(/\n/g, " | ")}`);
  console.log(`   cevap: ${yazi.slice(0, 500).replace(/\n+/g, " ")}`);
  console.log(`   kaynaklar: ${son.v.kaynakca.map((k) => (k.baglanti ? `${k.kitap} <${k.baglanti}>` : `${k.kitap} ${k.sayfa}`)).join(" ; ")}`);
}
console.log(`\nbu çalıştırma: $${toplam.toFixed(4)}`);
