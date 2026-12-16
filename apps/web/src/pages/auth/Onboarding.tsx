import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, Check, ShieldCheck } from '../../design-system/icons';
import { BrandMark, Button, NetworkLogo, Wordmark } from '../../design-system';
import { ONBOARDING_KEY } from '../../app/guards';
import { cx } from '../../lib/cx';
import s from './Onboarding.module.css';

/* ── Illustrations (décoratives, animées seulement quand l'écran est actif) ── */

function ArtWelcome() {
  return (
    <div className={s.welcome}>
      <span className={s.halo} />
      <span className={cx(s.ring, s.ring1)} />
      <span className={cx(s.ring, s.ring2)} />
      <div className={s.heroMark}>
        <BrandMark size={116} elevated />
      </div>
      <span className={cx(s.chip, s.chipT)}>
        <NetworkLogo network="TMONEY" size={22} />
        T-Money
      </span>
      <span className={cx(s.chip, s.chipF)}>
        <NetworkLogo network="FLOOZ" size={22} />
        Flooz
      </span>
    </div>
  );
}

function ArtBridge() {
  return (
    <div className={s.bridgeWrap}>
      <div className={s.bridge}>
        <div className={cx(s.node, s.nodeT)}>
          <NetworkLogo network="TMONEY" size={56} />
          <b>T-Money</b>
          <small>Mixx by Yas</small>
        </div>
        <div className={s.line}>
          <span className={s.pulse} />
          <span className={cx(s.pulse, s.pulseBack)} />
        </div>
        <div className={cx(s.node, s.nodeF)}>
          <NetworkLogo network="FLOOZ" size={56} />
          <b>Flooz</b>
          <small>Moov Africa</small>
        </div>
      </div>
      <div className={s.detect}>
        <span className={s.detectNum}>+228 97 12 34 56</span>
        <span className={s.detectTag}>
          <NetworkLogo network="FLOOZ" size={18} />
          Flooz détecté
        </span>
      </div>
    </div>
  );
}

function ArtFees() {
  const rows: [string, string, boolean?][] = [
    ['Vous envoyez', '10 000 F'],
    ['Frais', '120 F'],
    ['Total débité', '10 120 F'],
  ];
  return (
    <div className={s.receipt}>
      <div className={s.receiptHead}>
        <span>Récapitulatif</span>
        <small>Exemple</small>
      </div>
      {rows.map(([k, v], i) => (
        <div key={k} className={s.row} style={{ animationDelay: `${120 + i * 110}ms` }}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
      <div className={s.receiptRule} />
      <div className={cx(s.row, s.rowTotal)} style={{ animationDelay: '480ms' }}>
        <span>Il reçoit</span>
        <b>10 000 F</b>
      </div>
    </div>
  );
}

function ArtSecure() {
  const points = ['Confirmation par code PIN', 'Suivi de chaque étape', 'Remboursé si l’envoi échoue'];
  return (
    <div className={s.secure}>
      <div className={s.shield}>
        <ShieldCheck />
        <div className={s.pin} aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} style={{ animationDelay: `${300 + i * 180}ms` }} />
          ))}
        </div>
      </div>
      <ul className={s.points}>
        {points.map((p, i) => (
          <li key={p} style={{ animationDelay: `${200 + i * 130}ms` }}>
            <span className={s.tick}>
              <Check />
            </span>
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Contenu ── */

interface Step {
  eyebrow: string;
  title: ReactNode;
  text: string;
  art: ReactNode;
}

const STEPS: Step[] = [
  {
    eyebrow: 'Bienvenue',
    title: (
      <>
        Votre argent,
        <br />
        <em>chap chap.</em>
      </>
    ),
    text: 'ViraChap relie T-Money et Flooz pour envoyer, recevoir et payer en quelques secondes.',
    art: <ArtWelcome />,
  },
  {
    eyebrow: 'Transferts',
    title: (
      <>
        D’un réseau
        <br />
        <em>à l’autre.</em>
      </>
    ),
    text: 'De T-Money vers Flooz, ou l’inverse. Tapez le numéro : le réseau est reconnu tout seul.',
    art: <ArtBridge />,
  },
  {
    eyebrow: 'Transparence',
    title: (
      <>
        Les frais,
        <br />
        <em>avant de valider.</em>
      </>
    ),
    text: 'Vous voyez les frais et le montant reçu avant de confirmer. Aucune surprise.',
    art: <ArtFees />,
  },
  {
    eyebrow: 'Sérénité',
    title: (
      <>
        Protégé,
        <br />
        <em>du début à la fin.</em>
      </>
    ),
    text: 'Chaque envoi est confirmé par votre PIN et suivi en direct.',
    art: <ArtSecure />,
  },
];

export function Onboarding() {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const last = index === STEPS.length - 1;

  const finish = useCallback(() => {
    localStorage.setItem(ONBOARDING_KEY, '1');
    navigate('/connexion');
  }, [navigate]);

  const go = useCallback((i: number) => {
    const el = track.current;
    const next = Math.max(0, Math.min(STEPS.length - 1, i));
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(index + 1);
      if (e.key === 'ArrowLeft') go(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index]);

  return (
    <div className={s.root} data-step={index}>
      <div className={s.ambient} aria-hidden>
        <span className={s.blobA} />
        <span className={s.blobB} />
        <span className={s.blobC} />
      </div>

      <header className={s.top}>
        <Wordmark size="sm" />
        <button type="button" className={cx(s.skip, last && s.skipHidden)} onClick={finish} tabIndex={last ? -1 : 0}>
          Passer
        </button>
      </header>

      <div className={s.progress} role="tablist" aria-label="Étapes">
        {STEPS.map((st, i) => (
          <button
            key={st.eyebrow}
            type="button"
            role="tab"
            aria-selected={i === index}
            aria-label={`Étape ${i + 1} : ${st.eyebrow}`}
            className={cx(s.seg, i < index && s.segDone, i === index && s.segActive)}
            onClick={() => go(i)}
          >
            <span />
          </button>
        ))}
      </div>

      <div
        ref={track}
        className={s.track}
        onScroll={(e) => {
          const el = e.currentTarget;
          const i = Math.round(el.scrollLeft / el.clientWidth);
          if (i !== index) setIndex(i);
        }}
      >
        {STEPS.map((st, i) => (
          <section
            key={st.eyebrow}
            className={cx(s.slide, i === index && s.active)}
            aria-roledescription="diapositive"
            aria-label={`${i + 1} sur ${STEPS.length}`}
            aria-hidden={i !== index}
          >
            <div className={s.stage} aria-hidden>
              {st.art}
            </div>
            <div className={s.copy}>
              <p className={s.eyebrow}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                {st.eyebrow}
              </p>
              <h1 className={s.title}>{st.title}</h1>
              <p className={s.text}>{st.text}</p>
            </div>
          </section>
        ))}
      </div>

      <footer className={s.footer}>
        <Button size="lg" block iconRight={<ArrowRight />} onClick={() => (last ? finish() : go(index + 1))}>
          {last ? 'Commencer' : 'Suivant'}
        </Button>
        <p className={cx(s.legal, !last && s.legalHidden)}>
          Aucun mot de passe : un code SMS suffit.
        </p>
      </footer>
    </div>
  );
}
