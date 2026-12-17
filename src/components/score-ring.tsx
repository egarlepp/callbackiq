/** A practice score (out of 100) as a ring, as on Home's Prove column. */
export function ScoreRing({ score }: { score: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * c;
  return (
    <svg
      width="84"
      height="84"
      viewBox="0 0 84 84"
      role="img"
      aria-label={`Score ${score} of 100`}
      className="shrink-0"
    >
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke="var(--line)"
        strokeWidth="8"
      />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="8"
        strokeDasharray={`${filled} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 42 42)"
      />
      <text
        x="42"
        y="49"
        textAnchor="middle"
        fontSize="22"
        fontWeight="800"
        fill="var(--ink)"
      >
        {score}
      </text>
    </svg>
  );
}
