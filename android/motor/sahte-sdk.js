// Sınama için sahte Claude: globalThis.SENARYO içindeki cevapları sırayla, küçük parçalar halinde verir.
export class APIError extends Error {}
export class APIConnectionError extends APIError {}
export class AuthenticationError extends APIError {}
export class RateLimitError extends APIError {}
export default class Anthropic {
  constructor() {
    this.messages = {
      create: async () => ({ content: [{ type: "text", text: globalThis.SORGU || "enzim inhibitör aktivite" }] }),
      stream: (istek) => {
        globalThis.SON_ISTEK = istek.messages.at(-1).content;
        globalThis.CAGRI.push((istek.messages.at(-1).content.match(/<kaynak no=/g) || []).length);
        const metin = globalThis.SENARYO.shift();
        let dinleyici = () => {};
        return {
          on(_, f) { dinleyici = f; },
          async finalMessage() {
            for (let i = 0; i < metin.length; i += 7) dinleyici(metin.slice(i, i + 7));
            return { stop_reason: "end_turn" };
          },
        };
      },
    };
  }
}
