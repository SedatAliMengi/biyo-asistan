// Biyo-Asistan arayüzü: soru ve görsel gönderir, akan cevabı yazar, altına kaynak cümlesini koyar.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const akis = $("akis"), form = $("form"), soruKutusu = $("soru");

  let gecmis = [];       // [{role, content}] sunucuya giden sohbet geçmişi (yalnızca metin)
  let mesgul = false;
  let gorsel = null;     // gönderilmeyi bekleyen görsel (data URL)

  // ------------------------------------------------------------ yardımcılar
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const kacis = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const kilitle = (durum) => {
    mesgul = durum;
    $("sor").disabled = durum;
    $("ekle").disabled = durum;
    $("mikrofon").disabled = durum;
  };

  // Cevap metni -> HTML. Desteklenen: paragraf, madde listesi, numaralı liste, **kalın**.
  // Modelin [1], [2] kaynak numaraları gösterilmez; kaynak cevabın altında cümle olarak yazılır.
  function bicimle(metin) {
    const satirIci = (s) => kacis(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    const temiz = metin.replace(/\s*\[R?\d+\]/g, "").replace(/\s*\[R?\d*$/, "");
    const html = [];
    let liste = null;
    const kapat = () => { if (liste) { html.push(`</${liste}>`); liste = null; } };
    for (const ham of temiz.split("\n")) {
      const satir = ham.trim();
      if (!satir) { kapat(); continue; }
      const madde = satir.match(/^[-*•]\s+(.*)$/);
      const numara = satir.match(/^\d+[.)]\s+(.*)$/);
      if (madde || numara) {
        const tur = madde ? "ul" : "ol";
        if (liste !== tur) { kapat(); html.push(`<${tur}>`); liste = tur; }
        html.push(`<li>${satirIci((madde || numara)[1])}</li>`);
      } else {
        kapat();
        html.push(`<p>${satirIci(satir.replace(/^#+\s*/, ""))}</p>`);
      }
    }
    kapat();
    return html.join("");
  }

  // ------------------------------------------------------------ kaynak cümlesi
  function kaynakcaCiz(tur, kaynakca) {
    if (!kaynakca.length) return;
    const kutu = el("div", "kaynakca");
    kutu.append(el("b", null, kaynakca.length > 1 ? "Bilgilerim şu kaynaklardan geliyor:" : "Bilgilerim şu kaynaktan geliyor:"));
    const liste = el("ul");
    for (const k of kaynakca) {
      const parcalar = [k.kitap, k.yayin, k.baski, k.sayfa, k.baslik && `başlık: ${k.baslik}`].filter(Boolean);
      const li = el("li");
      li.append(el("span", null, parcalar.join(", ") + "."));
      if (k.gorsel) {
        const d = el("button", "hap kucuk", "Sayfayı gör");
        d.type = "button";
        d.dataset.gorsel = k.gorsel;
        li.append(d);
      } else if (k.baglanti && /^https?:\/\//.test(k.baglanti)) {
        // internet kaynağı ya da ÖSYM kitapçığı: tarayıcıda açılır
        const a = el("a", "hap kucuk", k.dugme || "Aç");
        a.href = k.baglanti;
        a.rel = "noopener noreferrer";
        li.append(a);
      }
      liste.append(li);
    }
    kutu.append(liste);
    tur.append(kutu);
  }

  // ------------------------------------------------------------ kitap sayfası
  let acikSayfa = null;
  let istek = 0;         // kapatıldıktan sonra gelen geç yanıt sayfayı yeniden açmasın

  async function sayfaAc(gorselAdi, yon = 0) {
    const sira = ++istek;
    try {
      let bilgi;
      if (window.BiyoMotor) {
        bilgi = await window.BiyoMotor.sayfa(gorselAdi, yon);
      } else {
        const r = await fetch(`/api/sayfa?gorsel=${encodeURIComponent(gorselAdi)}&yon=${yon}`);
        bilgi = r.ok ? await r.json() : null;
      }
      if (!bilgi) return;                // kitabın ilk/son sayfası
      if (sira !== istek) return;
      acikSayfa = bilgi.gorsel;
      const sayfa = /^\d+$/.test(bilgi.sayfa) ? `sayfa ${bilgi.sayfa}` : bilgi.sayfa;
      $("sayfa-adi").textContent = sayfa ? `${bilgi.kitap}, ${sayfa}` : bilgi.kitap;
      $("sayfa-resim").src = `media/${bilgi.gorsel}`;
      $("sayfa-resim").alt = $("sayfa-adi").textContent;
      $("sayfa-govde").scrollTop = 0;
      $("sayfa").hidden = false;
    } catch { /* bağlantı yoksa sayfa açılmaz; sohbet etkilenmez */ }
  }
  const sayfaKapat = () => { istek++; $("sayfa").hidden = true; };

  akis.addEventListener("click", (e) => {
    const d = e.target.closest("[data-gorsel]");
    if (d) sayfaAc(d.dataset.gorsel);
  });
  $("onceki").addEventListener("click", () => acikSayfa && sayfaAc(acikSayfa, -1));
  $("sonraki").addEventListener("click", () => acikSayfa && sayfaAc(acikSayfa, 1));
  $("kapat").addEventListener("click", sayfaKapat);
  $("sayfa").addEventListener("click", (e) => { if (e.target === $("sayfa")) sayfaKapat(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") sayfaKapat(); });

  // ------------------------------------------------------------ görsel ekleme
  // Fotoğraf gönderilmeden önce küçültülür: uzun kenar en çok 1568 piksel, JPEG.
  function kucult(dosya) {
    return new Promise((tamam, olmadi) => {
      const adres = URL.createObjectURL(dosya);
      const resim = new Image();
      resim.onload = () => {
        const oran = Math.min(1, 1568 / Math.max(resim.width, resim.height));
        const tuval = document.createElement("canvas");
        tuval.width = Math.round(resim.width * oran);
        tuval.height = Math.round(resim.height * oran);
        const c = tuval.getContext("2d");
        c.fillStyle = "#fff";
        c.fillRect(0, 0, tuval.width, tuval.height);
        c.drawImage(resim, 0, 0, tuval.width, tuval.height);
        URL.revokeObjectURL(adres);
        tamam(tuval.toDataURL("image/jpeg", 0.85));
      };
      resim.onerror = () => { URL.revokeObjectURL(adres); olmadi(new Error("görsel okunamadı")); };
      resim.src = adres;
    });
  }

  function gorselAyarla(veri) {
    gorsel = veri;
    $("onizleme").hidden = !veri;
    $("onizleme-resim").hidden = !veri;
    $("onizleme-yazi").textContent = "Görsel eklendi";
    if (veri) $("onizleme-resim").src = veri;
    soruKutusu.placeholder = veri ? "İsterseniz bir not ekleyin…" : "Sorunuzu yazın…";
  }

  $("ekle").addEventListener("click", () => $("dosya").click());
  $("gorsel-sil").addEventListener("click", () => gorselAyarla(null));
  $("dosya").addEventListener("change", async () => {
    const dosya = $("dosya").files[0];
    $("dosya").value = "";
    if (!dosya) return;
    // büyük fotoğrafın küçültülmesi bir iki saniye sürebilir; o sırada kutuda bilgi görünür
    $("onizleme-resim").hidden = true;
    $("onizleme-yazi").textContent = "Görsel hazırlanıyor…";
    $("onizleme").hidden = false;
    try { gorselAyarla(await kucult(dosya)); }
    catch { gorselAyarla(null); alert("Bu görsel açılamadı. Başka bir fotoğraf seçin."); }
  });

  // ------------------------------------------------------------ sesle sorma
  // Konuşulan soru yazıya çevrilip kutuya yazılır; kullanıcı görür, isterse düzeltir, sonra gönderir.
  // Uygulamada Android'in konuşma tanıması (window.BiyoCihaz), tarayıcıda varsa tarayıcınınki kullanılır.
  const Tanima = window.SpeechRecognition || window.webkitSpeechRecognition;
  const sesYaz = (metin) => {
    if (!metin) return;
    soruKutusu.value = (soruKutusu.value.trim() + " " + metin).trim();
    boyutla();
    soruKutusu.focus({ preventScroll: true });
  };
  window.biyoSes = (metin, hata) => {      // Android tarafı konuşma bitince bunu çağırır
    $("mikrofon").classList.remove("dinliyor");
    if (hata) alert(hata); else sesYaz(metin);
  };
  if (window.BiyoCihaz || Tanima) {
    $("mikrofon").hidden = false;
    $("mikrofon").addEventListener("click", () => {
      if (mesgul) return;
      if (window.BiyoCihaz) { window.BiyoCihaz.dinle(); return; }
      const t = new Tanima();
      t.lang = "tr-TR";
      t.onresult = (e) => sesYaz(e.results[0][0].transcript);
      t.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") alert("Ses alınamadı. Mikrofon iznini kontrol edin."); };
      t.onend = () => $("mikrofon").classList.remove("dinliyor");
      $("mikrofon").classList.add("dinliyor");
      t.start();
    });
  }

  // ------------------------------------------------------------ soru sorma
  async function sor(soru, resim) {
    if (mesgul) return;
    kilitle(true);
    const karsilama = $("karsilama");
    if (karsilama) karsilama.remove();

    const tur = el("div", "tur");
    const balon = el("div", "soru");
    if (resim) {
      const img = el("img");
      img.src = resim;
      img.alt = "Gönderdiğiniz görsel";
      balon.append(img);
    }
    if (soru) balon.append(el("span", null, soru));
    const cevap = el("div", "cevap bekliyor");
    tur.append(balon, cevap);
    akis.append(tur);
    // Soru ekranın üstüne gelir, cevap altına yazılır. Cevap uzadıkça ekran kendiliğinden kaymaz:
    // okuyan kişi baştan başlar, aşağıya kendi hızında iner.
    tur.scrollIntoView({ block: "start", behavior: "smooth" });

    let metin = "", bitti = false;
    const hata = (mesaj) => {
      bitti = true;
      if (metin) cevap.classList.remove("bekliyor"); else cevap.remove();
      tur.append(el("div", "hata", mesaj));
    };

    // sunucudan ya da uygulamanın içindeki motordan gelen olaylar
    const isle = (olay, veri) => {
      if (olay === "durum") {
        if (!metin) cevap.textContent = veri.t;          // "internette arıyorum…" gibi ara bilgi; cevap gelince silinir
      } else if (olay === "metin") {
        metin += veri.t;
        cevap.innerHTML = bicimle(metin);
      } else if (olay === "bitti") {
        bitti = true;
        cevap.classList.remove("bekliyor");
        kaynakcaCiz(tur, veri.kaynakca);
        gecmis.push(
          { role: "user", content: (resim ? "[Görsel gönderildi] " : "") + soru },
          { role: "assistant", content: metin.slice(0, 8000) },
        );
      } else if (olay === "hata") {
        hata(veri.mesaj);
      }
    };

    try {
      const istek = { question: soru, image: resim || null, history: gecmis.slice(-12) };
      if (window.BiyoMotor) {
        await window.BiyoMotor.sohbet(istek, isle);     // tablet/telefon: her şey uygulamanın içinde
      } else {
        const yanit = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(istek),
        });
        if (!yanit.ok || !yanit.body) {
          const ayrinti = await yanit.json().then((j) => j.detail).catch(() => null);
          hata(typeof ayrinti === "string" ? ayrinti : "Cevap alınamadı. Tekrar deneyin.");
          return;
        }
        const okuyucu = yanit.body.getReader();
        const cozucu = new TextDecoder();
        let tampon = "";
        for (;;) {
          const { value, done } = await okuyucu.read();
          if (done) break;
          tampon += cozucu.decode(value, { stream: true });
          let ayrac;
          while ((ayrac = tampon.indexOf("\n\n")) >= 0) {
            const blok = tampon.slice(0, ayrac);
            tampon = tampon.slice(ayrac + 2);
            const olay = (blok.match(/^event: (.*)$/m) || [])[1];
            const veriSatiri = (blok.match(/^data: (.*)$/m) || [])[1];
            if (olay && veriSatiri) isle(olay, JSON.parse(veriSatiri));
          }
        }
      }
      if (!bitti) hata("Cevap yarıda kesildi. Tekrar deneyin.");
    } catch (e) {
      console.error(e);
      // ağ hatası TypeError olarak gelir; başka her şey arayüzün kendi hatasıdır
      hata(e instanceof TypeError && !bitti
        ? "Sunucuya ulaşılamadı. İnternet bağlantısını kontrol edip tekrar deneyin."
        : "Cevap gösterilirken bir sorun oluştu. Sayfayı yenileyip tekrar deneyin.");
    } finally {
      kilitle(false);
    }
  }

  function boyutla() {
    soruKutusu.style.height = "auto";
    soruKutusu.style.height = soruKutusu.scrollHeight + 2 + "px";
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const soru = soruKutusu.value.trim();
    if ((!soru && !gorsel) || mesgul) return;
    const resim = gorsel;
    soruKutusu.value = "";
    gorselAyarla(null);
    boyutla();
    sor(soru, resim);
  });
  soruKutusu.addEventListener("input", boyutla);
  soruKutusu.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  // açılıştaki DNA sarmalı: her basamak bir öncekinden biraz gecikmeli döner
  const sarmal = $("sarmal");
  for (let i = 0; i < 14; i++) {
    const b = el("span", "basamak");
    b.style.setProperty("--g", `${(-i * 0.17).toFixed(2)}s`);
    b.append(el("i"), el("i"));
    sarmal.append(b);
  }

  $("yeni").addEventListener("click", () => {
    if (mesgul) return;
    if (gecmis.length && !confirm("Bu sohbet silinip yeni sohbet başlasın mı?")) return;
    location.reload();
  });

  if ("serviceWorker" in navigator && !window.BiyoMotor) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
