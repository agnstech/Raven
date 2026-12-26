// One continuous landscape for the welcome page and first-run checklist.
export function Hills() {
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-0 size-full"
      viewBox="0 0 740 850"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#9796f3" />
          <stop offset=".45" stopColor="#e6defe" />
          <stop offset=".68" stopColor="#ffdec2" />
          <stop offset="1" stopColor="#fbaf93" />
        </linearGradient>
        <linearGradient id="water" x2=".3" y2="1">
          <stop stopColor="#ffe9d9" />
          <stop offset=".43" stopColor="#b9affc" />
          <stop offset="1" stopColor="#6a69de" />
        </linearGradient>
        <linearGradient id="sun" x2=".1" y2="1">
          <stop stopColor="#fffce9" />
          <stop offset="1" stopColor="#ffe8be" />
        </linearGradient>
        <pattern
          id="rows"
          patternUnits="userSpaceOnUse"
          width="11"
          height="11"
          patternTransform="rotate(48)"
        >
          <path d="M0 0v11" stroke="#c0b6ff" strokeWidth="2" opacity=".37" />
        </pattern>
        <filter id="grain">
          <feTurbulence
            baseFrequency=".72"
            type="fractalNoise"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
        <g id="tree">
          <path fill="#201c59" d="M0 0Q-15 -8 -4 -62Q0 -83 4 -58Q12 0 0 0" />
          <path stroke="#201c59" strokeWidth="3" d="M0 0v12" />
        </g>
        <g id="villa">
          <path d="M0 0v-36l16-17 19 17V0" fill="#fff6db" />
          <path d="M35 0v-36h43V0" fill="#e4c0c2" />
          <path d="M16-53h44l21 17H35Z" fill="#bd6349" />
          <path d="M11 0v-20h10V0M43-17v-9h5v9M62-17v-9h5v9" fill="#473472" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0h740v850H0Z" />
      <circle fill="url(#sun)" cx="462" cy="380" r="94" />
      <g fill="#fff6fa" opacity=".5">
        <path d="M-20 286q110-3 185-19t190 13l-125-2 -125 15Z" />
        <path d="M567 245q100-38 220-19v14Z" />
        <path d="M312 359q76-21 176-4l-120 6Z" />
      </g>
      <g stroke="#393165" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M312 255q8 1 13 7 4-10 14-11M364 288q7 0 12 5 5-8 10-8M275 300q6 0 9 4 3-7 9-7" />
      </g>
      <path
        fill="#c1b8e5"
        d="M0 420q107-57 162-14l106 37 96-31 41 11 65-13 109 15 90-50 71-6v210H0Z"
      />
      <path fill="#a299de" d="M0 369c124 15 205 56 298 93s202-5 255-19q102-31 187-17v138H0Z" />
      <path fill="#7c76cf" d="M740 370Q604 391 527 448T298 523H740Z" />
      <path fill="#6862c0" d="M0 430Q164 425 245 481t195 49H0Z" />
      <path fill="url(#water)" d="M0 515H740V850H0Z" />
      <path
        fill="#fff5e9"
        opacity=".7"
        d="M413 523h111l-86 6h65l-97 7 31-6Zm-12 22h108l-61 3h-55Zm-122 4h36v1h-36Zm62 19h97l-39 3h-87Zm109 7h62v2h-62Z"
      />
      <path fill="#5152b6" d="M740 476Q574 508 560 524t-92 24h272Z" />
      <path fill="#5556bb" d="M0 464q139 5 233 65l136 20-213 32L0 622Z" />
      <path fill="#928bdd" d="M0 547q108-7 237 35T567 643L0 739Z" />
      <path fill="#4849ae" d="M740 532q-63 0-115 24t-248 67Q98 675 0 772v78h740Z" />
      <path fill="url(#rows)" d="M740 532q-63 0-115 24t-248 67Q98 675 0 772v78h740Z" />
      <use href="#tree" transform="translate(156 587) scale(.95)" />
      <use href="#tree" transform="translate(178 578) scale(1.3)" />
      <use href="#villa" transform="translate(211 581) scale(1.1)" />
      <use href="#villa" transform="translate(259 587) scale(.7)" />
      <path fill="#363589" d="M0 569q231-13 412 59t328 77v145H0Z" />
      <path fill="#8182ea" d="M0 625q116-52 304-28Q125 588 0 653Z" />
      <path fill="#292568" d="M740 589q-195 27-376 119T0 782v68h740Z" />
      <use href="#tree" transform="translate(523 629) scale(1.6)" />
      <use href="#tree" transform="translate(553 637) scale(2.25)" />
      <use href="#tree" transform="translate(587 617) scale(1.25)" />
      <path fill="#201d53" d="M740 705Q559 696 391 797L0 850H740Z" />
      <path fill="#8982ee" d="M740 784q-137-22-289 66h-37q150-99 326-66" />
      <path filter="url(#grain)" opacity=".11" d="M0 0h740v850H0Z" />
    </svg>
  );
}
