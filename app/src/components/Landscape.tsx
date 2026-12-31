import { memo, useId } from 'react';

// Each ridge is sampled from a hand-drawn profile. A fixed seed keeps its
// silhouette identical when the shelf is re-rendered or the theme changes.
function ridge(profile: number[], roughness: number, seed: number) {
  const n = 420;
  let d = '';
  for (let i = 0; i <= n; i++) {
    const t = i / n * (profile.length - 1);
    const j = Math.min(Math.floor(t), profile.length - 2);
    const k = t - j;
    const y = profile[j] * (1 - k) + profile[j + 1] * k;
    const x = i + seed;
    const grain = 2 * Math.sin(x * .16) + Math.cos(x * .41) + .55 * Math.cos(x * 1.3) + .34 * Math.sin(x * 2.7);
    d += (i ? 'L' : 'M') + i + ' ' + (y + grain * roughness).toFixed(1);
  }
  return d + 'V260H0Z';
}

const distance = ridge([143,147,148,142,145,149,146,137,141,129,134,119,128,122,113,117,104,110,113,106,96,88,91,104,108,104,97,92,103,90,81], 1.2, 1);
const highlands = ridge([150,143,149,157,155,144,148,145,140,147,143,134,139,131,136,130,134,122,116,110,118,127,125,137,127,112,103,99,90,87,79], 1.25, 21);
const woods = ridge([115,123,128,131,138,147,148,153,162,157,161,150,143,146,150,159,157,165,171,173,172,166,164,154,158,146,141,126,130,117,114], .85, 61);
const shore = ridge([147,153,159,166,164,169,176,181,182,186,191,196,198,205,211,221,224,232,232,226,217,201,194,186,179,174,165,166,154,143,136], .72, 92);

export const ReadingMark = () => (
  <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true">
    <circle cx="24" cy="9" r="5.4" fill="var(--sun)" />
    <path fill="currentColor" d="M3 10Q13 10 19 18V32Q13 25 3 25ZM37 10Q27 10 21 18V32Q27 25 37 25Z"/>
    <path d="M3 29Q12 29 17 35Q10 32 3 33ZM37 29Q28 29 23 35Q30 32 37 33Z" fill="currentColor"/>
  </svg>
);

export const Landscape = memo(function Landscape() {
  const id = useId().replace(/:/g, '');
  const paint = (name: string) => 'url(#' + id + name + ')';
  return (
    <div className="rwm-landscape" aria-hidden="true">
      <svg className="rwm-hills" viewBox="0 0 420 260" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id+'far'} x2="0" y2="1">
            <stop stopColor="var(--far)" /><stop offset=".52" stopColor="var(--mist)"/>
          </linearGradient>
          <linearGradient id={id+'mid'} x2="0" y2="1">
            <stop stopColor="var(--mid)" /><stop offset=".55" stopColor="var(--mist)"/>
          </linearGradient>
          <linearGradient id={id+'near'} x2="0" y2="1">
            <stop stopColor="var(--near)" /><stop offset=".64" stopColor="var(--water)"/>
          </linearGradient>
          <linearGradient id={id+'trees'} x2=".05" y2="1">
            <stop stopColor="var(--trees)" /><stop offset=".98" stopColor="var(--pine)"/>
          </linearGradient>
          <linearGradient id={id+'lake'} x2="0" y2="1">
            <stop stopColor="var(--mist)" /><stop offset="1" stopColor="var(--water)"/>
          </linearGradient>
          <path id={id+'fir'} d="M0 0l-1 5 -1 5 -2 3 2-1 -3 5 2-1 -4 6 3-1 -4 6 4-1 -5 6 8-1 1 5 1-5 8 1 -4-5 3 1 -4-6 3 1 -5-7 3 2 -3-6 2 1 -3-5Z"/>
        </defs>
        <path d={distance} fill={paint('far')}/>
        <path d={highlands} fill={paint('mid')}/>
        <path d={woods} fill={paint('near')}/>
        <path fill={paint('lake')} d="M0 172H260L292 171 253 174 306 173 337 177 378 176 420 173V260H0Z"/>
        <path fill="var(--near)" d="M420 141L387 154 359 161 341 166 323 171 297 174 336 175 304 178 420 180Z"/>
        <path d="M0 140Q100 160 172 174L223 177 177 178 246 183 178 187 0 198Z" fill="var(--water)"/>
        <g stroke="var(--sky)" opacity=".85" strokeWidth=".85" strokeLinecap="round">
          {Array.from({ length: 41 }, (_, i) => {
            const x = 195 + (i * 71.34) % 159;
            return <path key={i} d={'M'+x+' '+(175 + (i * 7.8) % 40)+'h'+(3 + (i * 17) % 32)} />;
          })}
        </g>
        <path d={shore} fill={paint('trees')}/>
        <g fill="var(--pine)">
          {Array.from({ length: 62 }, (_, i) => {
            const x = (i * 13.7) % 97;
            const h = (.35 + .6 * Math.cos(i * 7.2) ** 2) * (1.3 - x / 94);
            return <use key={i} href={'#'+id+'fir'} transform={`translate(${420-x} ${149+x*.42-28*h}) scale(${h*.7} ${h})`}/>;
          })}
        </g>
        <path d="M0 160C45 181 52 173 83 187S140 189 187 211Q236 228 299 213L420 167V260H0Z" fill="var(--pine)" opacity=".75"/>
        <path d="M0 177C77 199 124 191 178 220Q256 251 332 215L420 191V260H0Z" fill="var(--pine)" />
      </svg>
      <svg className="rwm-sky" viewBox="0 0 100 100">
        <circle cx="62" cy="43" r="20" fill="var(--sun)"/>
        <g fill="var(--pine)">
          <path d="M-9 43Q-3 41 1 46Q6 39 13 40Q5 42 1 49Q-3 44-9 43" />
          <path d="M14 58Q18 56 22 59Q25 54 31 54Q25 56 22 61Q18 58 14 58" />
          <path d="M25 31Q29 30 31 33Q35 29 39 30Q35 31 31 35Z"/>
        </g>
      </svg>
      <svg className="rwm-boat" viewBox="0 0 42 40">
        <path d="M3 31Q19 34 39 30L34 35H9Z" fill="var(--pine)"/>
        <path d="M22 2V32" stroke="var(--pine)" strokeWidth="1"/>
        <path d="M20 4Q15 13 6 28L20 29Z" fill="#fff9dc"/>
        <path d="M24 11L35 28 24 27Z" fill="#f49b61"/>
        <path d="M11 37H32M15 39H28" stroke="var(--trees)" strokeWidth="1"/>
      </svg>
      <div className="rwm-grain" />
    </div>
  );
});


// A small, open silhouette for chapter headings. No photo or network fetch.
export function ChapterHills() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="rwm-chapter-hills" viewBox="0 0 180 58" aria-hidden="true">
      <defs>
        <linearGradient id={id+'fog'} x2="0" y2="1">
          <stop stopColor="var(--accent-strong)" stopOpacity=".62" />
          <stop offset="1" stopColor="var(--accent-line)" stopOpacity=".012"/>
        </linearGradient>
      </defs>
      <circle cx="123" cy="17" r="10.5" fill="var(--sun)" />
      <g fill={'url(#'+id+'fog)'}>
        <path opacity=".53" d="M11 56L39 41 53 44 72 32 79 34 97 22 107 29 112 28 131 40 156 29 180 42V58Z"/>
        <path opacity=".74" d="M0 58L38 48 60 40 75 42 88 36 98 40 115 34 134 26 143 28 160 18 180 22V58Z"/>
        <path d="M56 58L84 45 96 49 112 46 137 37 146 38 166 29 180 26V58Z"/>
      </g>
      <path fill="var(--accent-strong)" d="M44 25Q49 24 51 27Q54 23 59 23Q54 25 51 29Q48 26 44 25M66 14Q69 13 71 16Q73 13 77 13Q73 14 71 17Q69 15 66 14"/>
    </svg>
  );
}
