import type { Processor } from "unified";
import type { Construct, State } from "micromark-util-types";
import type { Literal } from "mdast";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    inkFormula: "inkFormula";
    inkFormulaPart: "inkFormulaPart";
  }
}
declare module "mdast" {
  interface RootContentMap {
    inkFormula: PhrasingContentMap["inkFormula"];
  }
  interface PhrasingContentMap {
    inkFormula: Literal & { type: "inkFormula" };
  }
}

export const formulaLimit = 8192;
export function formulaParts(raw: string) {
  const left = /^\$(?!\$)/.test(raw) ? "$" : raw.slice(0, 2);
  const right = left === "\\(" ? "\\)" : left === "\\[" ? "\\]" : left;
  const display = left === "$$" || left === "\\[";
  return { left, right, display, body: raw.slice(left.length, -right.length) };
}

// Resolve delimiters during Markdown tokenization. Neither Markdown emphasis
// nor character escape processing may consume TeX inside a matched pair.
// A failed attempt falls back to normal Markdown without swallowing the rest.
const formula: Construct = {
  name: "inkFormula",
  tokenize(effects, ok, nok) {
    let style = "";
    let size = 0;
    let lastSpace = false;
    let visible = false;
    let escaped = false;
    // Escaped Markdown references such as C\[1\] are not display math.
    let mathematical = false;
    const boundary = this.previous === null || this.previous < 0;
    // Micromark uses separate void events for each physical line ending
    // when splicing multiline phrasing tokens into their enclosing blocks.
    let inPart = false;
    function consume(code: number | null) {
      const lineBreak = code !== null && code < -2;
      if (inPart && lineBreak) effects.exit("inkFormulaPart");
      if (!inPart || lineBreak) effects.enter("inkFormulaPart");
      effects.consume(code);
      if (lineBreak) effects.exit("inkFormulaPart");
      inPart = !lineBreak;
    }
    const start: State = (code) => {
      if (
        code === 36 &&
        this.previous === 36 &&
        this.events.at(-1)?.[1].type !== "inkFormula"
      )
        return nok(code);
      effects.enter("inkFormula");
      style = code === 36 ? "$" : "\\";
      consume(code);
      return opening;
    };
    const opening: State = (code) => {
      if (style === "\\") {
        if (code !== 40 && code !== 91) return nok(code);
        style = code === 40 ? "\\(" : "\\[";
      } else if (code === 36) style = "$$";
      else return body(code);
      consume(code);
      return body;
    };
    const done: State = (code) => {
      // E.g. "$5 and $10", "$10–$12", "$20 $30" are prices.
      if (
        !visible ||
        (style === "$" &&
          (lastSpace || (code !== null && code >= 48 && code <= 57)))
      )
        return nok(code);
      // A bare word inside escaped square brackets is common in link
      // labels, task text and mind maps. Only treat it as a standalone block.
      if (
        style === "\\[" &&
        !mathematical &&
        !(boundary && (code === null || code < -2))
      )
        return nok(code);
      effects.exit("inkFormulaPart");
      effects.exit("inkFormula");
      return ok(code);
    };
    const secondDollar: State = (code) => {
      if (code !== 36) return nok(code);
      consume(code);
      return done;
    };
    const body: State = (code) => {
      if (code === null || size > formulaLimit) return nok(code);
      const lineBreak = code < -2;
      const space = code === 32 || code < 0;
      if ((style === "$" || style === "\\(") && lineBreak) return nok(code);
      if (style === "$" && !size && space) return nok(code);
      if (escaped) {
        // A second opener cannot close an unmatched TeX pair.
        if (
          (style === "\\(" && code === 40) ||
          (style === "\\[" && code === 91)
        )
          return nok(code);
        if (
          (style === "\\(" && code === 41) ||
          (style === "\\[" && code === 93)
        ) {
          consume(code);
          return done;
        }
        mathematical = true;
        escaped = false;
      } else if (code === 92) escaped = true;
      else if (code === 36 && style.startsWith("$")) {
        consume(code);
        return style === "$$" ? secondDollar : done;
      }
      if ([43, 45, 47, 61, 94, 95, 123].includes(code)) mathematical = true;
      if (!space) visible = true;
      lastSpace = space;
      size++;
      consume(code);
      return body;
    };
    return start;
  },
};

export function remarkFormulas(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    text: { 36: formula, 92: formula },
  });
  (data.fromMarkdownExtensions ??= []).push({
    enter: {
      inkFormula(token) {
        this.enter(
          { type: "inkFormula", value: this.sliceSerialize(token) },
          token,
        );
      },
    },
    exit: {
      inkFormula(token) {
        this.exit(token);
      },
    },
  });
}
