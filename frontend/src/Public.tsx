import { useRef, useState } from 'react';
import { AreaSearch } from './account/CitySelect';
import { MapPin, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ArrowDown, CloudRain, Sun, Wind } from 'lucide-react';

function LocationFinder() {
  const finder = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState('');
  const [open, setOpen] = useState(false);
  return (
    <section
      className="zc-container zc-finder"
      aria-label="Work locations"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          setOpen(false);
          finder.current?.focus();
        }
      }}
    >
      <div className="zc-finder-top">
        <span className="zc-pin">
          <MapPin size={24} />
        </span>
        <div>
          <h2>{selected || 'Where do you work?'}</h2>
          <p>
            {selected
              ? 'Check the local forecast in your worker account. Plan availability depends on weather history.'
              : 'Find your work area across India, from metro hubs to smaller towns.'}
          </p>
        </div>
        <button
          type="button"
          ref={finder}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open
            ? 'Close directory'
            : selected
              ? 'Change location'
              : 'Find your city'}{' '}
          <ArrowUpRight size={18} />
        </button>
      </div>
      {open && (
        <AreaSearch
          onPick={(area) => {
            setSelected(area);
            finder.current?.focus();
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}
function ShiftMap() {
  return (
    <figure className="zc-map">
      <svg
        viewBox="0 0 500 332"
        role="img"
        aria-labelledby="shift-map-title"
        aria-describedby="shift-map-desc"
        xmlns="http://www.w3.org/2000/svg"
      >
        <title id="shift-map-title">A shift interrupted by rain</title>
        <desc id="shift-map-desc">
          A folded, illustrative route card. A solid teal journey from a pickup
          point becomes a dotted line where rain interrupts a rider’s route.
          This is not a map of observations.
        </desc>
        <defs>
          <pattern
            id="zc-rain"
            x="0"
            y="0"
            width="15"
            height="15"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(16)"
          >
            <path
              d="M3 0 V7"
              fill="none"
              stroke="#54869a"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </pattern>
          <clipPath id="zc-map-cut">
            <path d="M45 44 L183 27 L327 50 L453 31 L453 258 L327 277 L183 254 L45 271Z" />
          </clipPath>
        </defs>
        <path
          fill="#0b2036"
          d="M55 63 L190 47 L332 70 L466 50 L466 269 L330 294 L187 273 L55 288Z"
        />
        <g clipPath="url(#zc-map-cut)">
          <path fill="#dcece7" d="M34 19 H468 V289 H34Z" />
          <path fill="#cbdedc" d="M183 27 L327 50 V278 L183 255Z" />
          <g
            fill="none"
            stroke="#f8fcf8"
            strokeWidth="8"
            strokeLinejoin="round"
          >
            <path d="M17 92 L121 79 L183 86 L274 57 L419 91 L481 71 M19 163 L137 136 L220 153 L302 112 L475 124 M25 227 L113 211 L231 238 L317 201 L468 213 M86 33 L101 112 L80 164 L121 230 L119 290 M156 24 L166 91 L145 136 L186 182 L177 270 M237 18 L249 107 L230 150 L255 199 L235 278 M376 22 L353 96 L371 145 L340 201 L363 289 M431 17 L400 100 L421 143 L404 185 L425 271" />
          </g>
          <path
            d="M41 186 L104 166 L168 191 L229 177 L267 188 L325 168 L381 179 L459 153"
            fill="none"
            stroke="#acced5"
            strokeWidth="18"
          />
          <path
            d="M305 46 L460 26 V166 L420 182 L377 166 L342 176 L305 145 L321 104Z"
            fill="#bad5d9"
          />
          <path
            d="M305 46 L460 26 V166 L420 182 L377 166 L342 176 L305 145 L321 104Z"
            fill="url(#zc-rain)"
          />
          <path
            d="M183 27 V255 M327 50 V278"
            fill="none"
            stroke="#a9c2bd"
            strokeWidth="1.4"
          />
          <path
            d="M91 208 L145 195 L149 160 L177 143 L211 145 L242 120 L277 122 L295 102"
            fill="none"
            className="zc-route-line"
            pathLength="1"
            stroke="#08776d"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M306 100 L332 94 L355 106 L385 83 L408 87"
            fill="none"
            stroke="#82501b"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray="2 9"
          />
          <circle
            cx="91"
            cy="208"
            r="9"
            fill="#fff"
            stroke="#08776d"
            strokeWidth="5"
          />
          <circle
            cx="297"
            cy="102"
            r="11"
            fill="#ffdf94"
            stroke="#563d24"
            strokeWidth="3"
          />
          <path d="M294 98v8 m6-8v8" stroke="#563d24" strokeWidth="2.5" />
          <circle
            cx="409"
            cy="87"
            r="6"
            fill="#fffbeb"
            stroke="#82501b"
            strokeWidth="3"
          />
          <rect x="63" y="225" rx="5" width="78" height="25" fill="#102b45" />
          <text
            x="102"
            y="242"
            textAnchor="middle"
            fontFamily="system-ui,sans-serif"
            fontSize="13"
            fontWeight="600"
            fill="#fff"
          >
            Pickup
          </text>
          <rect x="256" y="63" rx="5" width="74" height="25" fill="#f9fcf7" />
          <text
            x="293"
            y="80"
            textAnchor="middle"
            fontFamily="system-ui,sans-serif"
            fontSize="13"
            fontWeight="650"
            fill="#102b45"
          >
            Pause
          </text>
        </g>
        <g fill="none" stroke="#a7c5cc" strokeWidth="2" strokeLinecap="round">
          <path d="M260 292h26 m10 0h6 M42 28l20-3 m-12 13l10-1 M429 284 l19-3" />
        </g>
      </svg>
      <figcaption>Illustrated shift route. Not a weather reading.</figcaption>
    </figure>
  );
}
const coverage = [
  {
    icon: CloudRain,
    title: 'Heavy rain',
    text: 'Accumulated rain can leave a delivery route unsafe or impassable. The plan sets the rainfall amount and measurement window.',
  },
  {
    icon: Sun,
    title: 'Extreme heat',
    text: 'A short spike is different from a sustained disruption. The plan checks both temperature and duration.',
  },
  {
    icon: Wind,
    title: 'Severe air pollution',
    text: 'A plan can use sustained or averaged air quality on India’s CPCB scale. The index scale matters as much as the reading.',
  },
];
const questions = [
  [
    'Is this real income protection?',
    'No. ZyloCover is a technology prototype, not a licensed insurer. Every policy, premium and payout is simulated. No money changes hands.',
  ],
  [
    'What does parametric mean?',
    'It means a measured event is checked against conditions written into a plan. An event in another area, or one below a threshold, is not enough.',
  ],
  [
    'Can an AI model decide whether I am paid?',
    'No. Rules determine eligibility and authorize simulated payouts. An advisory model may add context or flag a case for review; it cannot approve or deny a payout.',
  ],
  [
    'How do I know where an observation came from?',
    'Look for the Live or Simulated label beside the observation. Simulator events and seeded examples must be marked Simulated.',
  ],
];
export default function Public() {
  return (
    <main className="zc-public">
      <section className="zc-hero" aria-labelledby="zc-hero-title">
        <div className="zc-container zc-hero-inner">
          <div className="zc-hero-copy">
            <span className="zc-kicker">
              <MapPin size={16} /> For gig workers across India
            </span>
            <h1 id="zc-hero-title">
              When weather cuts a <em>shift short.</em>
            </h1>
            <p>
              Explore how a rainstorm, heatwave or smog episode can trigger a
              simulated income payout for a delivery partner in India.
            </p>
            <div className="zc-actions">
              <Link className="zc-button zc-button--primary" to="/register">
                Create a worker account <ArrowUpRight size={18} aria-hidden />
              </Link>
              <Link className="zc-link" to="/login">
                Sign in
              </Link>
            </div>
            <p className="zc-hero-fine">
              No payments. No real insurance policy.
            </p>
          </div>
          <ShiftMap />
        </div>
      </section>
      <LocationFinder />
      <nav className="zc-section-nav" aria-label="About ZyloCover">
        <div className="zc-container">
          <a href="#coverage">What’s covered</a>
          <a href="#how">How it works</a>
          <a href="#questions">Questions</a>
          <a href="#contact">Contact</a>
        </div>
      </nav>
      <section
        id="coverage"
        className="zc-band"
        aria-labelledby="coverage-heading"
      >
        <div className="zc-container">
          <div className="zc-section-intro">
            <h2 id="coverage-heading">Three ways a route can be disrupted.</h2>
            <p>
              Each plan sets its own triggers, waiting period and limits. A
              difficult day on the road doesn’t automatically qualify.
            </p>
          </div>
          <div className="zc-coverage-grid">
            {coverage.map(({ icon: Icon, title, text }) => (
              <article key={title}>
                <Icon size={30} strokeWidth={1.65} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section
        id="how"
        className="zc-band zc-band--fog"
        aria-labelledby="how-heading"
      >
        <div className="zc-container zc-split">
          <div>
            <h2 id="how-heading">Follow a shift through the rules.</h2>
            <p className="zc-aside-copy">
              See what was checked and why. No claim of lost earnings or
              personal bank details are needed for this demonstration.
            </p>
          </div>
          <ol className="zc-steps">
            <li>
              <h3>Choose your working area</h3>
              <p>
                Create a worker profile, review the plan terms and activate
                simulated cover for the area where you work.
              </p>
            </li>
            <li>
              <h3>Check the disruption</h3>
              <p>
                A verified observation is compared with your plan’s area,
                timing, threshold and exclusions. Its source stays visible.
              </p>
            </li>
            <li>
              <h3>Read the outcome</h3>
              <p>
                See the rule-by-rule explanation. Any simulated payout is capped
                by the event limit and the allowance left for that policy year.
              </p>
            </li>
          </ol>
        </div>
      </section>
      <section id="questions" className="zc-band" aria-labelledby="faq-heading">
        <div className="zc-container zc-split">
          <h2 id="faq-heading">Questions from the road.</h2>
          <div className="zc-faq">
            {questions.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <ArrowDown size={17} aria-hidden="true" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
      <p className="zc-container zc-attribution">
        Work area directory adapted from{' '}
        <a href="https://www.geonames.org/">GeoNames</a> under{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
      </p>
      <footer className="zc-public-foot" id="contact">
        <div className="zc-container zc-split">
          <div>
            <h2>Contact &amp; demo support</h2>
            <a href="/guide.html">Worker guide · हिन्दी · తెలుగు</a>
            <p>
              For help with this local demo, contact the developer or assessor
              who shared it with you. There is no claims desk or payment
              service.
            </p>
          </div>
          <div>
            <h3>Prototype, not insurance</h3>
            <p>
              ZyloCover is not a licensed insurer. Use fictional account and
              working-area details for this demonstration.
            </p>
          </div>
        </div>
      </footer>
    </main>
  );
}
