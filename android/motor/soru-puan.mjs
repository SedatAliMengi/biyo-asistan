// data/test/cevaplar.json'u cevap anahtarıyla karşılaştırır (ücretsiz).  node soru-puan.mjs
import { readFileSync } from "node:fs";
const kok = new URL("../../", import.meta.url);
const oku = (y) => JSON.parse(readFileSync(new URL(y, kok), "utf8"));
const sorular = oku("data/test/sorular.json"), cevaplar = oku("data/test/cevaplar.json");
const say = { dogru: 0, yanlis: 0, yok: 0, belirsiz: 0 }, konu = {}, liste = [];
let ikinci = 0, sure = 0;
for (const s of sorular) {
  const c = cevaplar[s.no];
  if (!c) continue;
  const bas = c.cevap.trimStart();
  const m = /(?:Doğru (?:şık|cevap|yanıt)|Cevap)[^A-E]{0,25}\**\s*([A-E])\b/.exec(c.cevap) || /\*\*([A-E])[)\*.]/.exec(c.cevap);
  let durum;
  if (bas.startsWith("Bu bilgi kaynaklarda bulunamadı") && !m) durum = "yok";
  else if (!m) durum = "belirsiz";
  else durum = m[1] === s.dogru ? "dogru" : "yanlis";
  say[durum]++;
  konu[s.konu] ??= { dogru: 0, toplam: 0 };
  konu[s.konu].toplam++; if (durum === "dogru") konu[s.konu].dogru++;
  if (c.ikinciDeneme) ikinci++;
  sure += c.sure;
  if (durum !== "dogru") liste.push(`${s.no} [${durum}] anahtar ${s.dogru}, model ${m ? m[1] : "-"}${bas.startsWith("Bu bilgi") ? " (bulunamadı ile başladı)" : ""}${c.ikinciDeneme ? " (2. deneme)" : ""} | ${s.konu}`);
}
console.log(say, "ikinci deneme:", ikinci, "ortalama süre:", (sure / Object.keys(cevaplar).length).toFixed(1));
console.table(konu);
console.log(liste.join("\n"));
