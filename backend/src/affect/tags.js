const TAG_OPEN = "⟦ad";
const GATEWAY_OPEN = '<worldbook type="echo-affect">';
const GATEWAY_CLOSE = "</worldbook>";
// A 120-code-point tag can take up to 240 UTF-16 code units.
const MAX_TAG_LENGTH = 240;

// The Python parser validates any event we retain. Hide misplaced and malformed
// tags too, including a partial tag when the upstream stream ends early.
export class AffectTags {
  #pending = "";
  #closing = "";
  #oversize = false;
  #candidate = null;

  get tag() {
    return this.#candidate;
  }

  push(text, final = false) {
    this.#pending += text || "";
    let visible = "";
    const emit = (part) => {
      if (part.trim()) this.#candidate = null;
      visible += part;
    };
    while (this.#pending) {
      if (this.#closing) {
        const end = this.#pending.toLowerCase().indexOf(this.#closing);
        if (end < 0) {
          if (this.#pending.length > MAX_TAG_LENGTH + this.#closing.length) {
            this.#oversize = true;
            const keep = this.#closing.length - 1;
            this.#pending = keep ? this.#pending.slice(-keep) : "";
          }
          break;
        }
        const gateway = this.#closing === GATEWAY_CLOSE;
        const tag = gateway ? this.#pending.slice(0, end).trim() : this.#pending.slice(0, end + 1);
        this.#candidate = !this.#oversize && tag.length <= MAX_TAG_LENGTH ? tag : null;
        this.#pending = this.#pending.slice(end + this.#closing.length);
        this.#closing = "";
        this.#oversize = false;
        continue;
      }

      const start = this.#pending.search(/[⟦<]/u);
      if (start < 0) {
        emit(this.#pending);
        this.#pending = "";
        break;
      }
      emit(this.#pending.slice(0, start));
      this.#pending = this.#pending.slice(start);
      const lower = this.#pending.toLowerCase();
      if (lower.startsWith(GATEWAY_OPEN)) {
        this.#candidate = null;
        this.#closing = GATEWAY_CLOSE;
        this.#pending = this.#pending.slice(GATEWAY_OPEN.length);
      } else if (lower.startsWith(TAG_OPEN) && /[:：⟧\s]/u.test(lower[TAG_OPEN.length] || "")) {
        this.#candidate = null;
        this.#closing = "⟧";
      } else if (GATEWAY_OPEN.startsWith(lower) || TAG_OPEN.startsWith(lower)) {
        if (final && lower.length < "<worldbook".length && lower.startsWith("<")) emit(this.#pending);
        break;
      } else {
        emit(this.#pending[0]);
        this.#pending = this.#pending.slice(1);
      }
    }

    if (final && (this.#closing || this.#pending)) {
      this.#candidate = null;
      this.#pending = "";
      this.#closing = "";
    }
    return visible;
  }
}

export function stripAffectTags(text) {
  if (typeof text !== "string") return text;
  // Some JSON replies hand their fields off to another consumer after decoding.
  const decodedTags = text.replace(/\\u27e6AD[^"\r\n]*?\\u27e7/gi, "");
  return new AffectTags().push(decodedTags, true);
}

export function affectBackground(background) {
  return '<attachment type="echo-affect">\n' + background.replace(/<\/attachment/gi, "&lt;/attachment") + "\n</attachment>";
}

export const affectGatewayRule = '请把心境标签放进最后一个 ' + GATEWAY_OPEN + '…' + GATEWAY_CLOSE +
  ' 块里，块里只写标签。没有变化时连块一起省略。';

export function stripAffectContext(text) {
  return text.replace(/<echo-affect-protocol>[\s\S]*?<\/echo-affect-protocol>(?:\n\n)?/g, "")
    .replace(/(?:\n\n)?<attachment type="echo-affect">[\s\S]*?<\/attachment>/g, "");
}
