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

let paket, ayar, istemci, dizin, sayfaSirasi;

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
  if (!ayar.deneme && ayar.anahtar) {
    istemci = new Anthropic({ apiKey: ayar.anahtar, dangerouslyAllowBrowser: true, maxRetries: 1 });
  }
}
const hazir = yukle();

// Şıklı soruların kalıp sözcükleri ("Yalnız I", "I ve II", "aşağıdakilerden hangisi") konu hakkında bir şey söylemez; aranmaz.
const KALIP = new Set("ii iii iv yalni hangi asagi sik".split(" "));

function ara(sorgu, k) {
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
  return Array.from(puan.keys()).filter((i) => puan[i] > 0).sort((a, b) => puan[b] - puan[a]).slice(0, k)
    .map((i) => paket.parcalar[i]);
}

// ---- ÖSYM çıkmış soruları (2015 ve sonrası): resmi cevap anahtarı uygulamanın içindedir
const SINAV_ADI = { YGS: "YGS Fen Bilimleri", LYS: "LYS-2 Biyoloji", TYT: "TYT Fen Bilimleri", AYT: "AYT Fen Bilimleri" };

// Sorgu adımının yazdığı "SINAV: 2019 AYT" ve "METIN: ..." satırlarını ayırır.
function sinavEtiketi(sorgu) {
  const s = /^\s*SINAV:\s*(\d{4})\s*(YGS|LYS|TYT|AYT)?/mi.exec(sorgu);
  const m = /^\s*METIN:\s*(.+)$/mi.exec(sorgu);
  const temiz = sorgu.split("\n").filter((x) => !/^\s*(SINAV|METIN):/i.test(x)).join(" ").trim();
  return { temiz, yil: s ? Number(s[1]) : 0, sinav: s && s[2] ? s[2].toUpperCase() : "", metin: m ? m[1] : "" };
}

// O yılın (ve biliniyorsa o sınavın) soruları içinden, metni en çok örtüşen en fazla iki aday.
function resmiAdaylar(etiket, soruMetni) {
  if (!paket.osym || etiket.yil < 2015) return [];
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
    model: paket.model, max_tokens: 400, system: sistem, ...kisa,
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
    const adaylar = konuDisi ? [] : resmiAdaylar(etiket, `${soru} ${etiket.metin} ${sorgu}`);
    const sorguMetni = `${soru} ${sorgu}`;
    let sonuclar = konuDisi ? [] : ara(sorguMetni, paket.top_k);

    // Cevabı yazar. bekleme=true iken cevabın başı tutulur: "bulunamadı" ile başlıyorsa ekrana hiç yazılmaz.
    const cevapla = async (kaynaklar, bekleme) => {
      const metin = `${resmiMetni(adaylar)}${kaynakMetni(kaynaklar)}\n\nSoru: ${soru || "Görseldeki soruyu ya da konuyu açıkla."}`;
      let cevap = "", karar = bekleme ? null : "yaz";     // null: henüz belli değil, "yaz", "sus"
      const akis = istemci.messages.stream({
        model: paket.model, max_tokens: 2000, system: paket.istem.cevap, ...kisa,
        messages: [...gecmis, { role: "user", content: gorsel ? [gorsel, { type: "text", text: metin }] : metin }],
      });
      akis.on("text", (t) => {
        cevap += t;
        if (karar === "yaz") { olay("metin", { t }); return; }
        if (karar === "sus") return;
        const bas = cevap.trimStart();
        if (bas.startsWith(YOK)) karar = "sus";
        else if (bas.length >= YOK.length || !YOK.startsWith(bas)) { karar = "yaz"; olay("metin", { t: cevap }); }
      });
      const son = await akis.finalMessage();
      return { cevap, red: son.stop_reason === "refusal", bulunamadi: karar === "sus", yazildi: karar === "yaz" };
    };

    let sonuc = await cevapla(sonuclar, !konuDisi);
    if (sonuc.bulunamadi) {
      // ilk aramada bulunamadı: iki kat geniş aramayla bir kez daha dene
      const genis = ara(sorguMetni, paket.top_k * 2);
      if (genis.length > sonuclar.length) {
        console.info("Biyo: ilk aramada bulunamadı, geniş arama deneniyor");
        sonuclar = genis;
        sonuc = await cevapla(sonuclar, false);
      } else {
        olay("metin", { t: sonuc.cevap });
      }
    } else if (!sonuc.yazildi && !sonuc.red) {
      olay("metin", { t: sonuc.cevap });                  // çok kısa cevap: karar verilemeden bitti
    }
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
      baski: "", baslik: "", sayfa: "", gorsel: null });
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

window.BiyoMotor = { sohbet, sayfa, hazir, ara: async (s, k) => { await hazir; return ara(s, k || paket.top_k); } };
