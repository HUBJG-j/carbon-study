import React from 'react'
function noise(seed: number) {
  const f = Math.sin(seed * 34.1229 + 12.77) * 12748.312
  return f - Math.floor(f)
}
function pine(x: number, y: number, h: number, c: string, i: number) {
  const w = h * (0.14 + noise(i) * 0.12)
  let points = '0,0 '
  for (const side of [1, -1]) {
    const pts: string[] = []
    for (let j = 1; j < 9; j++) {
      const t = j / 9
      pts.push(
        [side * w * t * 0.48, h * (t - 0.06)].join(','),
        [side * w * t * (0.82 + noise(j + side + i) * 0.37), h * (t + 0.06)].join(','),
      )
    }
    if (side === 1) points += pts.join(' ') + ' 0,' + h * 0.88 + ' '
    else points += pts.reverse().join(' ')
  }
  return (
    <g key={i} transform={'translate(' + x + ',' + (y - h) + ')'}>
      <path d={'M0 0V' + h} stroke={c} strokeWidth={Math.max(0.7, h / 34)} />
      <polygon points={points} fill={c} />
    </g>
  )
}
function forest(
  a: number,
  b: number,
  n: number,
  base: (x: number) => number,
  h: number,
  c: string,
  seed = 0,
) {
  return Array.from({ length: n }, (_, i) => {
    const x = a + ((b - a) * (i + noise(i + seed))) / n
    return pine(x, base(x) + 2, h * (0.42 + noise(i + seed * 7) * 0.7), c, i + seed)
  })
}
export const Landscape = React.memo(function Landscape() {
  return (
    <svg viewBox="0 0 820 242" preserveAspectRatio="xMaxYMax slice" className="landscape" aria-hidden>
      <defs>
        <linearGradient id="morning" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#e4ebe0" />
          <stop offset=".6" stopColor="#f6ebd1" />
          <stop offset="1" stopColor="#e8e6cf" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#f4f2e8" />
          <stop offset=".18" stopColor="#f4f2e8" stopOpacity=".9" />
          <stop offset=".52" stopColor="#f4f2e8" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="bank" x1="0" x2="0.2" y1="0" y2="1">
          <stop stopColor="#76977e" />
          <stop offset="1" stopColor="#325e4c" />
        </linearGradient>
        <linearGradient id="lake" x1="0" y1="0" x2=".4" y2="1">
          <stop stopColor="#f4edd1" />
          <stop offset="1" stopColor="#abc6b6" />
        </linearGradient>
        <filter id="grain" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill="url(#morning)" d="M0 0h820v242H0z" />
      <circle cx="552" cy="83" r="40" fill="#eab665" />
      <circle cx="552" cy="83" r="49" fill="none" stroke="#f7d69e" strokeWidth=".9" />
      <g fill="#fff7e6" opacity=".74">
        <path d="M315 66q27-6 51-5 22-17 55-8 43-6 83 9l34 2c-44 6-94 0-131 2Z" />
        <path d="M566 41q23-5 47-5 22-9 43-4 31-12 63 1l49 5-80 1-50 3Z" />
        <path d="M473 96l40-6 30 1 37 5h-43l-12 2Z" />
      </g>
      <path
        fill="#c8d2bf"
        d="M65 183l72-54 39 8 46-24 45 8 39-26 34 10 31-14 31 6 22-5 22 14 40 8 23-8 36 5 32-14 11 2 32-11 18-14 25-8 13-9 21 11 17-1 20-14 39-9 30 12 31-16 44-11v183H65Z"
      />
      <path
        fill="#b1c3ae"
        d="M210 168l74-39 26 1 35-9 21-12 27 8 40-19 23 6 53 26 48-11 22-11 35-4 75-29 23 5 47-18 35 18 35-26 37-8v156H211Z"
      />
      <path
        fill="#95ad98"
        d="M269 155l30-13 39 6 13-6 23 3 51-23 52 7 35 12 18-4 46-5 35-15 44-7 23-12 26-4 46-20 15 3 38-17 27-18v136H269Z"
      />
      <path fill="#d6dbbf" d="M284 145c51-14 120-6 180-5 55 0 94 22 158 11l68 3-52 25H200Z" />
      <path fill="#789b84" d="M555 158l44-9 50-15 43-20 61-6 67-30v106H555Z" />
      {forest(581, 820, 96, (x) => 157 - (x - 580) * 0.235 + 4 * Math.sin(x * 0.049), 19, '#789b84', 16)}
      <path fill="#73957e" d="M120 183q32-79 98-52l30-19q39-12 80 6l71 9 47 17 15 1q53 22 83 15l44 15H103Z" />
      {forest(268, 485, 84, (x) => 118 + (x - 268) * 0.168 + 4 * Math.sin(x * 0.04), 22, '#73957e', 7)}
      <path d="M190 166q217 7 325-2l95-5 198 15 22 75H156Z" fill="url(#lake)" />
      {Array.from({ length: 52 }, (_, i) => (
        <path
          key={i}
          d={
            'M' + (342 + noise(i + 76) * 414) + ' ' + (166 + noise(i + 122) * 74) + 'h' + (10 + noise(i) * 81)
          }
          stroke={i % 4 ? '#f8f2dc' : '#678e80'}
          opacity={i % 4 ? 0.72 : 0.35}
          strokeWidth={0.5 + noise(i) * 0.7}
        />
      ))}
      <path d="M94 156l109-18 62 5 32-3 54 13 44 4 70 23 49 7-79 2-64-5H126Z" fill="#5f856e" />
      {forest(222, 421, 54, (x) => 134 + (x - 222) * 0.18 + 5 * Math.sin(x * 0.031), 39, '#5f856e', 21)}
      <path d="M588 176c13-12 46-7 79-31 27-19 97-32 153-32v80c-82-3-194-4-232-17Z" fill="#547b66" />
      {forest(635, 818, 55, (x) => 162 - (x - 635) * 0.26 + 3 * Math.sin(x * 0.09), 44, '#547b66', 42)}
      <g transform="translate(514 172)" stroke="#4c6854" strokeWidth="1.25" fill="none" strokeLinecap="round">
        <path d="M0 4q17 4 39-1l-7 6H7Z" fill="#76644c" stroke="#76644c" />
        <path d="M20 4v-30" />
        <path d="M18-25 5 2 18 0Z" fill="#fffae9" stroke="none" />
        <path d="M22-19 33 0H22Z" fill="#f4d693" stroke="none" />
        <path d="M4 13h28m-11 3h19" opacity=".3" />
      </g>
      <path d="M170 230q60-15 96-31c83-42 139 12 262 23l93 28H50Z" fill="#83a087" />
      {forest(245, 460, 48, (x) => 186 + (x - 245) * 0.13 + Math.sin(x * 0.048) * 8, 42, '#83a087', 8)}
      <path d="M312 241c88 17 201-14 299-32 55-10 71-41 139-41l70-17v99H300Z" fill="url(#bank)" />
      {forest(590, 820, 67, (x) => 214 - (x - 590) * 0.19 + Math.sin(x * 0.05) * 7, 41, '#416e59', 44)}
      {forest(735, 829, 17, (x) => 215 - (x - 735) * 0.16, 103, '#345d4d', 92)}
      <path d="M535 245c74-18 143-15 208-46l85-11v66H535Z" fill="#2e5947" />
      {forest(636, 820, 30, (x) => 244 - (x - 636) * 0.22, 49, '#2e5947', 29)}
      <g fill="none" stroke="#3b5b4c" strokeWidth="1.65" strokeLinecap="round">
        <path d="M464 43q7-1 11 6 4-8 13-8" />
        <path d="M431 65q5-1 8 4 4-6 10-5" />
        <path d="M503 29q4 0 6 4 3-4 7-4" />
        <path d="M615 69q5 0 8 4 3-5 8-5" />
      </g>
      <rect
        width="820"
        height="242"
        filter="url(#grain)"
        opacity=".12"
        style={{ mixBlendMode: 'multiply' }}
      />
      <rect width="820" height="242" fill="url(#mist)" />
    </svg>
  )
})
export function Notebook() {
  return (
    <svg width="146" height="106" viewBox="0 0 146 106" fill="none" aria-hidden>
      <ellipse cx="73" cy="91" rx="60" ry="6" fill="#e7e9df" />
      <g transform="rotate(-8 62 52)">
        <rect x="30" y="18" width="80" height="72" rx="5" fill="#587965" stroke="#365d50" strokeWidth="1.5" />
        <rect x="33" y="15" width="74" height="72" rx="4" fill="#a8bf9d" stroke="#365d50" strokeWidth="1.5" />
        <path
          d="M33 79h74v5a4 4 0 0 1-4 4H37a4 4 0 0 1-4-4Z"
          fill="#ede5cc"
          stroke="#365d50"
          strokeWidth="1.3"
        />
        <path d="M40 83h64" stroke="#c3b99b" />
        <path d="M43 16v62" stroke="#698b75" strokeWidth="1.4" />
        <rect x="53" y="29" width="42" height="25" rx="3" fill="#fbf7e9" stroke="#587965" />
        <path d="M61 37h25m-25 7h16" stroke="#7c947f" strokeWidth="2" strokeLinecap="round" />
        <path d="M71 80v15l6-4 6 4V80" fill="#d09450" stroke="#ae683b" />
      </g>
      <g transform="rotate(26 111 60)">
        <path d="M106 31h10v51l-5 10-5-10Z" fill="#edbe71" stroke="#835b38" strokeWidth="1.5" />
        <path d="M106 36h10m-5 1v44m-5 0h10" stroke="#ab6a39" />
        <path d="M106 31v-5q5-4 10 0v5Z" fill="#d78970" stroke="#835b38" />
        <path d="M109 88h4l-2 4Z" fill="#4a4c3c" />
      </g>
      <path
        d="M18 36v12m-6-6h12m87-33v10m-5-5h10M13 67h5m-2.5-2.5v5"
        stroke="#bf9755"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
