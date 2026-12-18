// Biyo-Asistan motoru: uygulamanın içinde çalışan arama + Claude çağrısı.
// scripts/server.py'nin yaptığı işi tablette yapar; arayüz (app.js) window.BiyoMotor'u görünce sunucu yerine bunu kullanır.
import Anthropic, { APIConnectionError, APIError, AuthenticationError, RateLimitError } from "@anthropic-ai/sdk";

const K1 = 1.5, B = 0.75, KOK = 5;
const KATLA = { "ç": "c", "ğ": "g", "ı": "i", "ö": "o", "ş": "s", "ü": "u", "â": "a", "î": "i", "û": "u" };
const DUR = new Set(("ve veya ile de da ki bu şu o bir için gibi daha en çok ise ya hem ne mi mı mu mü " +
  "olan olarak olur olup her kadar sonra önce göre ancak fakat ama the of and").split(" "));

// scripts/rag.py içindeki tokenize ile aynı: küçük harf, aksan katlama, ilk 5 harf
function sozcukler(metin) {
  const kucuk = metin.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase();
  const cikti = [];
  for (const s of kucuk.match(/[\p{L}\p{N}_]+/gu) || []) {
    if (DUR.has(s) || s.length < 2 || /^\d+$/.test(s)) continue;
    cikti.push(s.replace(/[çğıöşüâîû]/g, (h) => KATLA[h]).slice(0, KOK));
  }
  return cikti;
}

let paket, ayar, istemci, dizin, sayfaSirasi, osymDizin;

async function yukle() {
  [paket, ayar] = await Promise.all([
    fetch("veri/paket.json").then((r) => r.json()),
    fetch("veri/ayar.json").then((r) => r.json()),
  ]);
  // BM25 dizini: sözcük -> [parça no, o parçadaki sayısı, ...]
  const gonderi = new Map();
  const uzunluk = new Float32Array(paket.parcalar.length);
  let toplam = 0;
  paket.parcalar.forEach((p, i) => {
    const say = new Map();
    const liste = sozcukler(p.t);
    for (const s of liste) say.set(s, (say.get(s) || 0) + 1);
    uzunluk[i] = liste.length;
    toplam += liste.length;
    for (const [s, n] of say) {
      let g = gonderi.get(s);
      if (!g) gonderi.set(s, (g = []));
      g.push(i, n);
    }
  });
  dizin = { gonderi, uzunluk, ortalama: toplam / paket.parcalar.length };
  sayfaSirasi = new Map(paket.sayfalar.map((s, i) => [s[0], i]));
  // ÖSYM soruları (etiketsiz eşleştirme için): her sorunun kök sözcükleri, kök + şık sözcükleri, sözcüğün kaç kökte geçtiği
  const temizle = (m) => new Set(sozcukler(m).filter((x) => !KALIP.has(x)));
  const kok = (paket.osym || []).map((q) => temizle(q.soru));
  const tam = (paket.osym || []).map((q) => temizle(q.soru + " " + Object.values(q.siklar).join(" ")));
  const gecen = new Map();
  for (const k of kok) for (const x of k) gecen.set(x, (gecen.get(x) || 0) + 1);
  osymDizin = { kok, tam, gecen };
  if (!ayar.deneme && ayar.anahtar) {
    istemci = new Anthropic({ apiKey: ayar.anahtar, dangerouslyAllowBrowser: true, maxRetries: 1 });
  }
}
const hazir = yukle();

// Şıklı soruların kalıp sözcükleri ("Yalnız I", "I ve II", "aşağıdakilerden hangisi") konu hakkında bir şey söylemez; aranmaz.
const KALIP = new Set("ii iii iv yalni hangi asagi sik".split(" "));

function sirala(sorgu, k) {
  const N = paket.parcalar.length;
  const puan = new Float32Array(N);
  for (const s of sozcukler(sorgu)) {
    if (KALIP.has(s)) continue;
    const g = dizin.gonderi.get(s);
    if (!g) continue;
    const idf = Math.log(1 + (N - g.length / 2 + 0.5) / (g.length / 2 + 0.5));
    for (let j = 0; j < g.length; j += 2) {
      const i = g[j], tf = g[j + 1];
      puan[i] += idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * dizin.uzunluk[i] / dizin.ortalama));
    }
  }
  return Array.from(puan.keys()).filter((i) => puan[i] > 0).sort((a, b) => puan[b] - puan[a]).slice(0, k);
}
const ara = (sorgu, k) => sirala(sorgu, k).map((i) => paket.parcalar[i]);

// Çok konulu sorular (I, II, III öncülleri gibi): ana sorgunun yanında her alt konu ayrı aranır.
// k parçanın yaklaşık %60'ı ana sorgudan, kalanı alt sorgulardan sırayla gelir; alt sorgu yoksa ara() ile aynıdır.
function araCok(ana, altlar, k) {
  const r0 = sirala(ana, k);
  const listeler = (altlar || []).map((a) => sirala(a, k)).filter((l) => l.length);
  if (!listeler.length) return r0.map((i) => paket.parcalar[i]);
  const secilen = [], var_ = new Set();
  const ekle = (i) => { if (i !== undefined && !var_.has(i) && secilen.length < k) { var_.add(i); secilen.push(i); } };
  for (const i of r0.slice(0, Math.ceil(k * 0.6))) ekle(i);
  for (let sira = 0; secilen.length < k && sira < k; sira++) for (const l of listeler) ekle(l[sira]);
  for (const i of r0) ekle(i);
  return secilen.map((i) => paket.parcalar[i]);
}

// ---- ÖSYM çıkmış soruları (2015 ve sonrası): resmi cevap anahtarı uygulamanın içindedir
const SINAV_ADI = { YGS: "YGS Fen Bilimleri", LYS: "LYS-2 Biyoloji", TYT: "TYT Fen Bilimleri", AYT: "AYT Fen Bilimleri" };

// Sorgu adımının yazdığı "ALT: ...", "SINAV: 2019 AYT" ve "METIN: ..." satırlarını ayırır.
function sinavEtiketi(sorgu) {
  const s = /^\s*SINAV:\s*(\d{4})\s*(YGS|LYS|TYT|AYT)?/mi.exec(sorgu);
  const m = /^\s*METIN:\s*(.+)$/mi.exec(sorgu);
  const satir = sorgu.split("\n").map((x) => x.trim()).filter(Boolean);
  const al = (ad) => satir.filter((x) => new RegExp(`^${ad}:`, "i").test(x)).map((x) => x.replace(/^\w+:\s*/, "")).filter(Boolean);
  const alt = al("ALT").slice(0, 3);
  // SORGU satırı varsa yalnızca o okunur (model araya açıklama yazsa da aramaya karışmaz); yoksa etiketsiz satırlar
  const ana = al("SORGU");
  const temiz = (ana.length ? ana.slice(0, 1) : satir.filter((x) => !/^(SINAV|METIN|ALT):/i.test(x)).slice(0, 2)).join(" ").trim();
  return { temiz, alt, yil: s ? Number(s[1]) : 0, sinav: s && s[2] ? s[2].toUpperCase() : "", metin: m ? m[1] : "" };
}

// Etiket yoksa: bütün yıllar içinde kullanıcının metniyle iki yönlü örtüşen tek soru (varsa).
//   a: adayın kökünün ne kadarı kullanıcının metninde geçiyor;  b: kullanıcının metninin ne kadarı adayda (kök + şıklar) geçiyor
function etiketsizAday(aranan) {
  const N = paket.osym.length;
  const agirlik = (x) => Math.log(1 + N / (osymDizin.gecen.get(x) || 0.5));
  let tumSorgu = 0;
  for (const x of aranan) tumSorgu += agirlik(x);
  let iyi = null;
  osymDizin.kok.forEach((kok, i) => {
    let ortak = 0, tum = 0, adet = 0;
    for (const x of kok) { const w = agirlik(x); tum += w; if (aranan.has(x)) { ortak += w; adet++; } }
    if (adet < 3) return;
    let sorguOrtak = 0;
    for (const x of aranan) if (osymDizin.tam[i].has(x)) sorguOrtak += agirlik(x);
    const a = ortak / tum, b = sorguOrtak / tumSorgu;
    const uygun = (adet >= 5 && a >= 0.6 && b >= 0.5) || (a >= 0.9 && b >= 0.6) || (adet >= 12 && a >= 0.35 && b >= 0.7);
    if (globalThis.AYIKLA && a * b > 0.2) console.log("   ", paket.osym[i].yil, paket.osym[i].sinav, paket.osym[i].no, "a", a.toFixed(2), "b", b.toFixed(2), "adet", adet, uygun);
    if (uygun && (!iyi || a * b > iyi.puan)) iyi = { q: paket.osym[i], puan: a * b };
  });
  return iyi ? [iyi.q] : [];
}

// O yılın (ve biliniyorsa o sınavın) soruları içinden, metni en çok örtüşen en fazla iki aday.
function resmiAdaylar(etiket, soruMetni) {
  if (!paket.osym || !paket.osym.length) return [];
  if (!etiket.yil) return etiketsizAday(new Set(sozcukler(soruMetni).filter((s) => !KALIP.has(s))));
  if (etiket.yil < 2015) return [];
  const havuz = paket.osym.filter((q) => q.yil === etiket.yil && (!etiket.sinav || q.sinav === etiket.sinav));
  if (!havuz.length) return [];
  const belge = havuz.map((q) => new Set(sozcukler(q.soru + " " + Object.values(q.siklar).join(" "))));
  const gecen = new Map();
  for (const b of belge) for (const s of b) gecen.set(s, (gecen.get(s) || 0) + 1);
  const aranan = new Set(sozcukler(soruMetni).filter((s) => !KALIP.has(s)));
  return havuz.map((q, i) => {
    let puan = 0;
    for (const s of aranan) if (belge[i].has(s)) puan += Math.log(1 + havuz.length / gecen.get(s));
    return { q, puan };
  }).filter((x) => x.puan > 0).sort((a, b) => b.puan - a.puan).slice(0, 2).map((x) => x.q);
}

function resmiMetni(adaylar) {
  if (!adaylar.length) return "";
  const parca = adaylar.map((q, i) =>
    `<aday no="${i + 1}" sinav="${q.yil} ${q.sinav}" soru_no="${q.no}" resmi_cevap="${q.dogru}">\n${q.soru}\n` +
    Object.entries(q.siklar).map(([h, m]) => `${h}) ${m}`).join("\n") + "\n</aday>");
  return "<resmi_cevaplar>\n" + parca.join("\n") + "\n</resmi_cevaplar>\n\n";
}

function yer(p) {
  const ad = paket.kitaplar[p.s].tam;
  const sayfa = p.p.filter(Boolean);
  if (!sayfa.length) return ad;
  if (!/^\d+$/.test(sayfa[0])) return `${ad}, ${sayfa[0]}`;
  const son = sayfa[sayfa.length - 1];
  return `${ad}, s. ${sayfa[0] === son ? son : sayfa[0] + "-" + son}`;
}

function kaynakMetni(sonuclar) {
  const parca = sonuclar.map((p, i) =>
    `<kaynak no="${i + 1}" yer="${yer(p)}">\n${p.t}${p.f ? `\n(Bu sayfalardaki şekiller: ${p.f})` : ""}\n</kaynak>`);
  return "<kaynaklar>\n" + parca.join("\n") + "\n</kaynaklar>";
}

function araliklar(etiketler) {
  const sayi = [...new Set(etiketler.map(Number))].sort((a, b) => a - b);
  const dizi = [];
  for (const n of sayi) {
    if (dizi.length && n === dizi[dizi.length - 1][1] + 1) dizi[dizi.length - 1][1] = n;
    else dizi.push([n, n]);
  }
  return dizi.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

// Cevapta kullanılan parçaları kitap + başlığa göre toplar; her biri tek bir kaynak cümlesi olur.
function kaynakca(sonuclar, kullanilan) {
  const grup = new Map();
  for (const n of kullanilan) {
    const p = sonuclar[n - 1];
    const anahtar = p.s + "|" + p.b;
    if (!grup.has(anahtar)) grup.set(anahtar, { s: p.s, b: p.b, sayi: [], diger: [], gorsel: new Map() });
    const g = grup.get(anahtar);
    p.p.forEach((etiket, i) => {
      if (/^\d+$/.test(etiket)) { g.sayi.push(etiket); if (!g.gorsel.has(etiket)) g.gorsel.set(etiket, p.g[i]); }
      else if (etiket && !g.diger.includes(etiket)) { g.diger.push(etiket); g.gorsel.set(etiket, p.g[i]); }
      if (!g.ilk) g.ilk = p.g[i];
    });
  }
  // başlığı bulunamayan sayfalar: aynı kitaptan tek bir başlıklı grup varsa ona katılır
  for (const [anahtar, g] of [...grup]) {
    if (g.b) continue;
    const baslikli = [...grup.values()].filter((x) => x.s === g.s && x.b);
    if (baslikli.length !== 1) continue;
    const h = baslikli[0];
    h.sayi.push(...g.sayi);
    for (const d of g.diger) if (!h.diger.includes(d)) h.diger.push(d);
    for (const [e, gr] of g.gorsel) if (!h.gorsel.has(e)) h.gorsel.set(e, gr);
    grup.delete(anahtar);
  }
  return [...grup.values()].map((g) => {
    const kitap = paket.kitaplar[g.s];
    const parca = [];
    let gorsel = g.ilk;
    if (g.sayi.length) {
      parca.push("sayfa " + araliklar(g.sayi));
      gorsel = g.gorsel.get(String(Math.min(...g.sayi.map(Number)))) || gorsel;
    }
    parca.push(...g.diger);
    return { kitap: kitap.ad, yayin: kitap.yayin, baski: kitap.baski, baslik: g.b, sayfa: parca.join(", "), gorsel };
  });
}

function hataMesaji(e) {
  const metin = String((e && e.message) || e);
  if (metin.includes("credit balance")) return "Asistanın kullanım kredisi bitmiş. Sedat'a haber verin.";
  if (e instanceof AuthenticationError) return "Asistanın anahtarı geçersiz. Sedat'a haber verin.";
  if (e instanceof RateLimitError) return "Şu an çok fazla soru geldi. Bir dakika sonra tekrar deneyin.";
  if (e instanceof APIConnectionError) return "İnternet bağlantısı kurulamadı. Bağlantıyı kontrol edip tekrar deneyin.";
  if (e instanceof APIError && e.status >= 500) return "Cevap servisi şu an yanıt vermiyor. Biraz sonra tekrar deneyin.";
  return "Cevap alınamadı. Tekrar deneyin; sürerse Sedat'a haber verin.";
}

// "Seni kim yaptı?" türü sorular Claude'a gitmeden burada cevaplanır.
const USTA = "Beni yapan ustam Sedat kendisi efsane bir yazılımcıdır :)";
const KIM_YAPTI = [
  /\b(seni|sizi|bunu|bu (uygulamayi|robotu|asistani|programi)) kim(ler)? (yapti|yaratti|gelistirdi|yazdi|tasarladi|uretti|programladi|kodladi|olusturdu|egitti)/,
  /\bkim(ler)? (yapti|yaratti|gelistirdi|yazdi|tasarladi|uretti|programladi|kodladi|olusturdu) (seni|sizi|bunu|bu (uygulamayi|robotu|asistani|programi))/,
  /\b(yapimcin|yaraticin|gelistiricin|sahibin|ustan|yapanin|programcin|yazilimcin) kim/,
  /\bkimin eserisin/,
  /\bkim tarafindan (yapildin|gelistirildin|yaratildin|tasarlandin|programlandin|yazildin)/,
  /\bwho (made|created|built|developed|programmed) you/,
];
function kimYaptiMi(soru) {
  const duz = soru.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase().replace(/[çğıöşüâîû]/g, (h) => KATLA[h]).replace(/\s+/g, " ");
  return KIM_YAPTI.some((r) => r.test(duz));
}

const YOK = "Bu bilgi kaynaklarda bulunamadı";   // scripts/ask.py içindeki 3. kuralla aynı cümle
const EKSIK = "EKSİK";                           // 12. kural: bir öncül ya da şık kaynaklarda yok
const ISARET = [YOK, EKSIK];
const ZORLA_NOTU = "\n\nNot: Kaynaklar bazı öncüller için yetersiz olsa da elindeki bilgiyle en olası şıkkı seç ve hangi " +
  "öncülün kaynaklarda bulunmadığını açıkça belirt. EKSİK yazma.";
const TEKRAR_NOTU = "\n\nNot: Bu kez iki kat daha çok kaynak var. Dikkatle oku: aranan bilgi başka sözcüklerle, " +
  "bir örnekte, tabloda ya da şekil açıklamasında geçiyor olabilir.";
// internet yedeği açıkken: bu kaynaklarda da yoksa yarım cevap yerine "bulunamadı" denir, ardından internette aranır
const TEKRAR_WEB = " Asıl sorulan bilgi bu kaynaklarda da yoksa yan bilgilerle yarım bir cevap yazma ve tahmin etme; yalnızca " +
  "\"Bu bilgi kaynaklarda bulunamadı.\" (ya da 12. kuraldaki durumda EKSİK) yaz.";
// "internetten bak", "google'da ara" gibi açık istekler
function internetIstendi(soru) {
  const duz = soru.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase().replace(/[çğıöşüâîû]/g, (h) => KATLA[h]);
  return /\binternet|\bgoogle|\bweb\b|\bwebde|\bnette\b|\bnetten\b/.test(duz);
}
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
async function yavasYaz(metin, olay) {
  for (const parca of metin.match(/\S+\s*/g) || []) { await bekle(20); olay("metin", { t: parca }); }
}

function gorselBlogu(veriAdresi) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(veriAdresi);
  if (!m) throw new Error("görsel okunamadı");
  return { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } };
}

const yazi = (mesaj) => mesaj.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
const kisa = { thinking: { type: "disabled" }, output_config: { effort: "low" } };
// Şıklı ve hesaplı sorularda model cevaptan önce düşünür (olasılık, kromozom sayısı gibi hesaplarda hata azalır)
const dusunerek = { thinking: { type: "adaptive" }, output_config: { effort: "medium" } };
const soruMu = (soru, etiket, gorsel) => !!etiket.metin || !!gorsel || /(^|\s)[A-E]\)\s/.test(soru) || /(^|\s)I{1,3}\.\s/.test(soru) ||
  /olasılı|kaçtır|kaç tane|kaç çeşit|kaç farklı|hesapla|çaprazla/i.test(soru);

async function aramaSorgusu(soru, gecmis, gorsel) {
  let icerik, sistem;
  if (gorsel) {
    icerik = [gorsel, { type: "text", text: `Kullanıcının yazdığı: ${soru || "(yazı yok)"}` }];
    sistem = paket.istem.gorsel;
  } else {
    const konusma = gecmis.slice(-6).map((m) => `${m.role === "user" ? "Kullanıcı" : "Asistan"}: ${m.content.slice(0, 600)}`);
    icerik = [...konusma, `Kullanıcı (son soru): ${soru}`].join("\n");
    sistem = paket.istem.arama;
  }
  const mesaj = await istemci.messages.create({
    model: paket.model, max_tokens: 300, system: sistem, ...kisa,
    messages: [{ role: "user", content: icerik }],
  });
  return yazi(mesaj) || soru;
}

async function sohbet({ question, image, history }, olay) {
  try {
    await hazir;
    const soru = (question || "").trim();
    const gecmis = history || [];

    if (!image && kimYaptiMi(soru)) {
      await yavasYaz(USTA, olay);
      olay("bitti", { kaynakca: [] });
      return;
    }

    if (ayar.deneme) {
      if (!soru) {
        await yavasYaz("**Deneme modu:** görsel alındı, ama Claude kapalı olduğu için okunamıyor. " +
          "Görselin yanına bir soru yazarsanız kitaplarda ararım.", olay);
        olay("bitti", { kaynakca: [] });
        return;
      }
      const sonuclar = ara(soru, paket.top_k);
      let metin = "**Deneme modu:** bu cevap Claude'dan değil, bulunan parçaların ilk cümlelerinden derlendi.\n\n";
      sonuclar.slice(0, 3).forEach((p, i) => {
        metin += `- ${p.t.split(/(?<=[.!?])\s+/).slice(1, 3).join(" ").slice(0, 280)} [${i + 1}]\n`;
      });
      await yavasYaz(metin, olay);
      olay("bitti", { kaynakca: kaynakca(sonuclar, sonuclar.slice(0, 3).map((_, i) => i + 1)) });
      return;
    }
    if (!istemci) { olay("hata", { mesaj: "Asistanın anahtarı tanımlı değil. Sedat'a haber verin." }); return; }

    const gorsel = image ? gorselBlogu(image) : null;
    const etiket = sinavEtiketi(await aramaSorgusu(soru, gecmis, gorsel));
    const sorgu = etiket.temiz;
    const konuDisi = sorgu.includes("KONU DIŞI");
    // etiketsiz eşleştirmede Claude'un eklediği arama sözcükleri karışmasın: yalnızca kullanıcının metni ve sorunun kökü
    const adaylar = konuDisi ? [] : resmiAdaylar(etiket, etiket.yil ? `${soru} ${etiket.metin} ${sorgu}` : `${soru} ${etiket.metin}`);
    const sorguMetni = `${soru} ${sorgu}`;
    let sonuclar = konuDisi ? [] : araCok(sorguMetni, etiket.alt, paket.top_k);
    // Kullanıcı çıkmış soru dedi (etiket var) ama uygulamadaki resmi kayıtlarda karşılığı yok
    const etiketNotu = etiket.yil && !konuDisi
      ? `\n<sinav_etiketi>${etiket.yil} ${etiket.sinav}</sinav_etiketi>` : "";
    const soruSatiri = `\n\nSoru: ${soru || "Görseldeki soruyu ya da konuyu açıkla."}`;
    const webAcik = !!paket.web && !konuDisi;
    const cozum = !konuDisi && soruMu(soru, etiket, gorsel);
    const ayar2 = cozum ? { ...dusunerek, max_tokens: 5000 } : { ...kisa, max_tokens: 2000 };
    if (cozum) olay("durum", { t: "Soruyu çözüyorum…" });

    // Cevabı yazar. bekleme=true iken cevabın başı tutulur: "bulunamadı" ile başlıyorsa ekrana hiç yazılmaz.
    const cevapla = async (kaynaklar, bekleme, not = "") => {
      const metin = `${resmiMetni(adaylar)}${kaynakMetni(kaynaklar)}${etiketNotu}${not}${soruSatiri}`;
      let cevap = "", karar = bekleme ? null : "yaz";     // null: henüz belli değil, "yaz", "sus"
      const akis = istemci.messages.stream({
        model: paket.model, system: paket.istem.cevap, ...ayar2,
        messages: [...gecmis, { role: "user", content: gorsel ? [gorsel, { type: "text", text: metin }] : metin }],
      });
      akis.on("text", (t) => {
        cevap += t;
        if (karar === "yaz") { olay("metin", { t }); return; }
        if (karar === "sus") return;
        const bas = cevap.replace(/^[\s*_#>"“]+/, "");      // model cümleyi **kalın** ya da tırnak içinde yazabilir
        if (ISARET.some((x) => bas.startsWith(x))) karar = "sus";
        else if (!ISARET.some((x) => x.startsWith(bas))) { karar = "yaz"; olay("metin", { t: cevap }); }
      });
      const son = await akis.finalMessage();
      return { cevap, red: son.stop_reason === "refusal", bulunamadi: karar === "sus", yazildi: karar === "yaz" };
    };

    // Kitaplarda bulunamayınca (ya da kullanıcı internetten istediğinde) Claude'un web aramasıyla cevaplar.
    // Aramadan önce yazılan metin ekrana verilmez; arama hiç yapılmadıysa metin en sonda yazılır.
    const webCevapla = async (kaynaklar) => {
      const metin = `${resmiMetni(adaylar)}${kaynakMetni(kaynaklar)}${etiketNotu}${soruSatiri}`;
      const mesajlar = [...gecmis, { role: "user", content: gorsel ? [gorsel, { type: "text", text: metin }] : metin }];
      const alinti = new Map(), bulunan = [];
      let cevap = "", tutulan = "", arandi = false, son;
      for (let tur = 0; tur < 3; tur++) {
        const akis = istemci.messages.stream({
          model: paket.model, system: paket.istem.web, ...ayar2, max_tokens: cozum ? 6000 : 2500, messages: mesajlar,
          tools: [{ type: "web_search_20250305", name: "web_search", max_uses: paket.web.max,
            user_location: { type: "approximate", country: "TR", timezone: "Europe/Istanbul" } }],
        });
        akis.on("streamEvent", (e) => {
          if (e.type === "content_block_start" && e.content_block.type === "web_search_tool_result") { arandi = true; tutulan = ""; }
        });
        akis.on("text", (t) => { if (arandi) { cevap += t; olay("metin", { t }); } else tutulan += t; });
        son = await akis.finalMessage();
        for (const b of son.content) {
          if (b.type === "text") {
            for (const c of b.citations || []) if (c.url && !alinti.has(c.url)) alinti.set(c.url, c.title || "");
          } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
            for (const r of b.content) if (r.url) bulunan.push([r.url, r.title || ""]);
          }
        }
        if (son.stop_reason !== "pause_turn") break;
        mesajlar.push({ role: "assistant", content: son.content });
      }
      if (!arandi && tutulan) { cevap = tutulan; olay("metin", { t: tutulan }); }
      if (!alinti.size) for (const [u, t] of bulunan.slice(0, 3)) if (!alinti.has(u)) alinti.set(u, t);
      return { cevap, red: son.stop_reason === "refusal", web: [...alinti].slice(0, 6), kaynaklar };
    };
    const yazdir = (s) => { if (!s.yazildi && !s.red) olay("metin", { t: s.cevap }); };

    let sonuc, web = null;
    // doğrudan internete gidilen durumlar: kullanıcı açıkça istedi, ya da çıkmış soru dedi ama resmi kayıtlarda karşılığı yok
    if (webAcik && (internetIstendi(soru) || (etiket.yil && !adaylar.length))) {
      olay("durum", { t: "İnternette arıyorum…" });
      try { web = await webCevapla(sonuclar); } catch (e) { console.warn("Biyo: web araması yapılamadı", e); }
    }
    if (!web) {
      sonuc = await cevapla(sonuclar, !konuDisi);
      if (sonuc.bulunamadi) {
        // ilk aramada bulunamadı: iki kat geniş aramayla bir kez daha dene
        const genis = araCok(sorguMetni, etiket.alt, paket.top_k * 2);
        if (genis.length > sonuclar.length) {
          console.info("Biyo: ilk aramada bulunamadı, geniş arama deneniyor");
          olay("durum", { t: "Kitaplarda daha geniş arıyorum…" });
          sonuclar = genis;
          sonuc = await cevapla(sonuclar, true, TEKRAR_NOTU + (webAcik ? TEKRAR_WEB : ""));
        }
        if (sonuc.bulunamadi && webAcik) {
          // kitaplarda yok: internetten ara
          console.info("Biyo: kitaplarda bulunamadı, internette aranıyor");
          olay("durum", { t: "Kitaplarda bulamadım, internette arıyorum…" });
          try { web = await webCevapla(sonuclar.slice(0, paket.top_k)); } catch (e) { console.warn("Biyo: web araması yapılamadı", e); }
        }
        // internet de yoksa: "EKSİK" ekrana yazılmaz, eldeki bilgiyle çözmesi istenir
        if (!web && sonuc.bulunamadi && sonuc.cevap.replace(/^[\s*_#>"“]+/, "").startsWith(EKSIK)) {
          sonuc = await cevapla(sonuclar.slice(0, paket.top_k), false, ZORLA_NOTU);
        } else if (!web) yazdir(sonuc);
      } else {
        yazdir(sonuc);                                    // çok kısa cevap: karar verilemeden bitti
      }
    }
    if (web) { sonuc = web; sonuclar = web.kaynaklar; }
    if (sonuc.red) {
      olay("hata", { mesaj: "Bu soru cevaplanamadı. Soruyu başka biçimde sormayı deneyin." });
      return;
    }
    const cevap = sonuc.cevap;
    const kullanilan = [...new Set([...cevap.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))]
      .filter((n) => n > 0 && n <= sonuclar.length).sort((a, b) => a - b);
    const liste = kaynakca(sonuclar, kullanilan);
    const resmi = /\[R(\d)\]/.exec(cevap);
    const q = resmi && adaylar[Number(resmi[1]) - 1];
    if (q) liste.unshift({ kitap: `ÖSYM ${q.yil} ${SINAV_ADI[q.sinav] || q.sinav}, temel kitapçık soru ${q.no}`, yayin: "resmi cevap anahtarı",
      baski: "", baslik: "", sayfa: "", gorsel: null, baglanti: q.kaynak || "", dugme: "Kitapçığı aç" });
    for (const [adres, baslik] of (web ? web.web : [])) {
      let site = "";
      try { site = new URL(adres).hostname.replace(/^www\./, ""); } catch (e) { continue; }
      const ad = baslik.length > 70 ? baslik.slice(0, 67).trimEnd() + "…" : baslik;
      liste.push({ kitap: `İnternet: ${ad || site}`, yayin: ad ? site : "", baski: "", baslik: "", sayfa: "", gorsel: null,
        baglanti: adres, dugme: "Sayfayı aç" });
    }
    olay("bitti", { kaynakca: liste });
  } catch (e) {
    console.error(e);
    olay("hata", { mesaj: hataMesaji(e) });
  }
}

// Bir sayfa görüntüsünün kendisi (yon=0) ya da aynı kitaptaki önceki/sonraki sayfası.
async function sayfa(gorsel, yon) {
  await hazir;
  const i = sayfaSirasi.get(gorsel);
  if (i === undefined) return null;
  const hedef = paket.sayfalar[i + yon];
  if (!hedef || hedef[2] !== paket.sayfalar[i][2]) return null;
  return { gorsel: hedef[0], sayfa: hedef[1], kitap: paket.kitaplar[hedef[2]].ad };
}

window.BiyoMotor = {
  sohbet, sayfa, hazir,
  ara: async (s, k) => { await hazir; return ara(s, k || paket.top_k); },
  // sınamalar için
  araCok: async (s, alt, k) => { await hazir; return araCok(s, alt, k || paket.top_k); },
  resmiAdaylar: async (etiket, metin) => { await hazir; return resmiAdaylar(etiket, metin); },
};
