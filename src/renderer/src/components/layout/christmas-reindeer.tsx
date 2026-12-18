export function ChristmasReindeer(): React.JSX.Element {
  return (
    <svg
      className="christmas-reindeer-sprite text-foreground"
      viewBox="0 0 68 58"
      aria-hidden="true"
    >
      <g className="reindeer-body" fill="currentColor">
        {[
          { x: 19, phase: '-140ms', far: true },
          { x: 39, phase: '-10ms', far: true },
          { x: 16, phase: '-210ms', far: false },
          { x: 36, phase: '-75ms', far: false }
        ].map(({ x, phase, far }) => (
          <g key={x} transform={`translate(${x} 34)`} opacity={far ? 0.64 : 1}>
            <g className="reindeer-leg" style={{ animationDelay: `calc(1.25s + ${phase})` }}>
              <path d="M-3-2 Q-4 4 -1 10 L2 11 Q4 4 3-2Z" />
              <g transform="translate(0 10)">
                <path
                  className="reindeer-hoof"
                  style={{ animationDelay: `calc(1.25s + ${phase})` }}
                  d="M-1-1 L-3 9 -1 11 4 11 2 8 2 0Z"
                />
              </g>
            </g>
          </g>
        ))}
        <path d="M12 28 Q8 28 7 22 Q12 22 15 26 Q22 21 34 25 Q40 26 44 16 L51 21 Q48 29 44 35 Q39 40 28 37 Q14 40 12 32Z" />
        <g className="reindeer-head">
          <path d="M44 19 Q39 18 38 13 Q43 12 46 16 Q51 12 55 17 L62 20 Q63 25 57 25 L49 23 45 26Z" />
          <path
            d="M48 16 Q43 11 43 4 M44 11 L39 8 38 5 M44 9 L48 6 49 3 M50 15 L52 9 52 5 M52 10 L56 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="53" cy="18" r="1" className="fill-background" />
          <circle cx="61" cy="21" r="2" className="fill-primary" />
        </g>
      </g>
    </svg>
  )
}
