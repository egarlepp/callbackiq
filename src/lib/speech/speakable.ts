/*
 * Rewrites the few things a local voice reads badly (money, thousands,
 * percentages, sales acronyms) the way a person would say them. The text on
 * screen is never changed.
 */

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALE: Record<string, string> = { k: "thousand", m: "million", b: "billion", bn: "billion" };
const CURRENCY: Record<string, string> = { $: "dollars", "€": "euros", "£": "pounds" };

/** A whole number below a million in words; larger ones are left as digits. */
export function numberWords(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n >= 1_000_000) return String(n);
  if (n < 20) return ONES[n] ?? String(n);
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberWords(n % 100)}` : ""}`;
  return `${numberWords(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${numberWords(n % 1000)}` : ""}`;
}

/** "1,250" in words; a decimal, or a number too big to spell, keeps its digits without the commas. */
function amount(text: string): string {
  const plain = text.replace(/,/g, "");
  return text.includes(",") ? numberWords(Number(plain)) : plain;
}

export function speakable(text: string): string {
  return text
    .replace(/([$€£])\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(k|m|bn|b)\b|\s(thousand|million|billion)\b)?/gi, (_all, sign: string, n: string, short?: string, long?: string) => {
      const scale = short ? SCALE[short.toLowerCase()] : long?.toLowerCase();
      return [amount(n), scale, CURRENCY[sign]].filter(Boolean).join(" ");
    })
    .replace(/\b(\d+(?:\.\d+)?)(k|m|bn)\b/gi, (_all, n: string, s: string) => `${n} ${SCALE[s.toLowerCase()]}`)
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g, (n) => amount(n))
    .replace(/(\d)\s?%/g, "$1 percent")
    .replace(/\b(ARR|MRR|NRR|GRR|ACV|TCV|KPIs?|OKRs?|RFPs?|SLAs?)\b/g, (a) => a.replace(/s$/, "").split("").join(" ") + (a.endsWith("s") ? "s" : ""))
    .replace(/\s*&\s*/g, " and ")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
