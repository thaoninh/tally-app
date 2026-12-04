export type FaceState = 'idle' | 'listen' | 'work' | 'speak' | 'off';

const LABELS: Record<FaceState, string> = {
  idle: 'Tally is ready',
  listen: 'Tally is listening',
  work: 'Tally is working',
  speak: 'Tally answered',
  off: 'Tally couldn’t answer',
};

/**
 * The Tally agent's face (bug #35): a tally mark. Its animations live in globals.css (.tally-face)
 * and stop under reduced motion.
 */
export function TallyFace({ state, size = 32, className = '', decorative = false }: { state: FaceState; size?: number; className?: string; decorative?: boolean }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      data-state={state}
      className={`tally-face shrink-0 ${className}`}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : LABELS[state]}
    >
      <circle className="disc" cx="50" cy="50" r="48" />
      <circle className="ring" cx="50" cy="50" r="44" />
      <g>
        {[30, 43, 56, 69].map((x) => (
          <line key={x} className="s" x1={x} y1="30" x2={x} y2="70" />
        ))}
      </g>
      <line className="x" x1="22" y1="66" x2="78" y2="34" />
    </svg>
  );
}
