/*
 * Agreement between the scorer and a person's own grades, for the Phase 0 gate:
 * the scorer must be within ±1 point of the person's grade on at least 80% of answers.
 */

export interface GradedPair {
  id: string;
  /** Person's grade per dimension (1-5); dimensions they left out are skipped. */
  human: Readonly<Record<string, number>>;
  model: Readonly<Record<string, number>>;
  /**
   * Dimensions that count toward answer agreement. Others are still compared
   * and reported per dimension. Defaults to every dimension the person graded.
   */
  gate?: readonly string[];
}

export interface AgreementReport {
  /** Share of answers where every gated dimension the person graded is within the tolerance. */
  answerAgreement: number;
  /** Answers counted in answerAgreement: those with at least one gated grade. */
  gatedAnswers: number;
  /** Share of individual dimension grades within the tolerance. */
  dimensionAgreement: number;
  perDimension: Record<string, { agreement: number; meanDifference: number; count: number; exact: number }>;
  disagreements: { id: string; key: string; human: number; model: number }[];
}

export function measureAgreement(pairs: readonly GradedPair[], tolerance = 1): AgreementReport {
  let answersOk = 0;
  let answersGated = 0;
  let dimsOk = 0;
  let dimsTotal = 0;
  const stats = new Map<string, { ok: number; exact: number; sumDiff: number; count: number }>();
  const disagreements: AgreementReport["disagreements"] = [];

  for (const p of pairs) {
    let allOk = true;
    let graded = 0;
    let gated = 0;
    const gate = p.gate ? new Set(p.gate) : null;
    for (const [key, human] of Object.entries(p.human)) {
      const model = p.model[key];
      if (model === undefined) throw new Error(`Answer ${p.id}: scorer has no "${key}" dimension`);
      graded += 1;
      const counts = gate === null || gate.has(key);
      if (counts) gated += 1;
      const diff = model - human;
      const ok = Math.abs(diff) <= tolerance;
      const s = stats.get(key) ?? { ok: 0, exact: 0, sumDiff: 0, count: 0 };
      s.count += 1;
      if (diff === 0) s.exact += 1;
      s.sumDiff += diff;
      if (ok) s.ok += 1;
      stats.set(key, s);
      dimsTotal += 1;
      if (ok) dimsOk += 1;
      else {
        if (counts) allOk = false;
        disagreements.push({ id: p.id, key, human, model });
      }
    }
    if (graded === 0) throw new Error(`Answer ${p.id} has no grades`);
    if (gated === 0) continue;
    answersGated += 1;
    if (allOk) answersOk += 1;
  }

  return {
    answerAgreement: answersGated === 0 ? 0 : answersOk / answersGated,
    gatedAnswers: answersGated,
    dimensionAgreement: dimsTotal === 0 ? 0 : dimsOk / dimsTotal,
    perDimension: Object.fromEntries(
      [...stats].map(([k, s]) => [
        k,
        { agreement: s.ok / s.count, meanDifference: s.sumDiff / s.count, count: s.count, exact: s.exact / s.count },
      ]),
    ),
    disagreements,
  };
}

/**
 * A 90% Wilson range for an agreement share: with 10 answers an 80% result is
 * consistent with anything from about 55% to 93%, which the page should say.
 */
export function agreementRange(agreeing: number, total: number, z = 1.645): { low: number; high: number } {
  if (total <= 0) return { low: 0, high: 1 };
  const p = agreeing / total;
  const z2 = z * z;
  const centre = p + z2 / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
  const denom = 1 + z2 / total;
  return { low: Math.max(0, (centre - spread) / denom), high: Math.min(1, (centre + spread) / denom) };
}
