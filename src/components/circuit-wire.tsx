/*
 * The circuit-trace graphic: faint traces that end in
 * a node, with a short teal pulse running from each node out to the edge.
 * Pure SVG + CSS (see .wire in globals.css); the pulse is hidden for people
 * who ask for reduced motion. Each trace is drawn from its node outward, so
 * the pulse travels the same way as on the website.
 */

export interface WireTrace {
  /** Path from the node to the edge, e.g. "M170 74h96l34-34h120". Keep it under 500 units long. */
  d: string;
  node: { x: number; y: number };
  /** Draw a moving pulse on this trace. */
  pulse?: boolean;
}

/** Staggered so the pulses never move in step (the website uses 0, 2.4 s and 4.6 s on a 7 s loop). */
const PULSE_DELAYS = ["0s", "2.4s", "4.6s"] as const;

export function CircuitWire({
  width,
  height,
  traces,
  nodeRadius = 3.5,
  className = "",
}: {
  width: number;
  height: number;
  traces: readonly WireTrace[];
  nodeRadius?: number;
  className?: string;
}) {
  let pulseIndex = 0;
  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`wire pointer-events-none absolute ${className}`}
    >
      <g className="wire-base">
        {traces.map((t) => (
          <g key={t.d}>
            <path d={t.d} />
            <circle cx={t.node.x} cy={t.node.y} r={nodeRadius} />
          </g>
        ))}
      </g>
      {traces
        .filter((t) => t.pulse)
        .map((t) => (
          <path
            key={`pulse-${t.d}`}
            d={t.d}
            className="wire-pulse"
            style={{
              animationDelay: PULSE_DELAYS[pulseIndex++ % PULSE_DELAYS.length],
            }}
          />
        ))}
    </svg>
  );
}

/** The home banner: the website's hero traces, unchanged. */
export const HERO_TRACES: readonly WireTrace[] = [
  { d: "M170 74h96l34-34h120", node: { x: 170, y: 74 }, pulse: true },
  { d: "M216 140h84l44-44h76", node: { x: 216, y: 140 }, pulse: true },
  { d: "M280 202h48l34-34h58", node: { x: 280, y: 202 }, pulse: true },
  { d: "M350 244h70", node: { x: 350, y: 244 } },
];
