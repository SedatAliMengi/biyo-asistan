// Sınama için sahte Claude: globalThis.SENARYO içindeki cevapları sırayla, küçük parçalar halinde verir.
// Senaryo öğesi düz yazıysa kitap cevabıdır; { metin, once, alinti, ara } nesnesiyse web aramalı cevaptır.
export class APIError extends Error {}
export class APIConnectionError extends APIError {}
export class AuthenticationError extends APIError {}
export class RateLimitError extends APIError {}
export default class Anthropic {
  constructor() {
    this.messages = {
      create: async () => ({ content: [{ type: "text", text: globalThis.SORGU || "enzim inhibitör aktivite" }] }),
      stream: (istek) => {
        const son = istek.messages.at(-1).content;
        globalThis.SON_ISTEK = son;
        globalThis.CAGRI.push((son.match(/<kaynak no=/g) || []).length);
        (globalThis.WEB_CAGRI ||= []).push(!!istek.tools);
        const s = globalThis.SENARYO.shift();
        if (s === undefined) throw new Error("senaryo bitti: beklenmeyen Claude çağrısı");
        const web = typeof s === "object";
        if (web && !istek.tools) throw new Error("web cevabı beklenirken araçsız çağrı geldi");
        const metin = web ? s.metin : s;
        const d = {};
        const parcala = (m) => { for (let i = 0; i < m.length; i += 7) d.text && d.text(m.slice(i, i + 7)); };
        return {
          on(ad, f) { d[ad] = f; return this; },
          async finalMessage() {
            if (!web) { parcala(metin); return { stop_reason: "end_turn", content: [{ type: "text", text: metin }] }; }
            if (s.once) parcala(s.once);                 // aramadan önce yazılan, ekrana gitmemesi gereken metin
            const icerik = [];
            if (s.ara !== false) {
              d.streamEvent && d.streamEvent({ type: "content_block_start", content_block: { type: "web_search_tool_result" } });
              icerik.push({ type: "web_search_tool_result", content: [
                { type: "web_search_result", url: "https://www.ornek.edu.tr/konu", title: "Örnek Üniversitesi" },
                { type: "web_search_result", url: "https://baska.org/sayfa", title: "Başka Sayfa" }] });
            }
            parcala(metin);
            icerik.push({ type: "text", text: metin, citations: s.alinti || [] });
            return { stop_reason: "end_turn", content: icerik };
          },
        };
      },
    };
  }
}
