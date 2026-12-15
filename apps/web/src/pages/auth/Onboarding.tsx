import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight } from '../../design-system/icons';
import { Button, NetworkBadge } from '../../design-system';
import { ONBOARDING_KEY } from '../../app/guards';
import { cx } from '../../lib/cx';
import s from './auth.module.css';

const SLIDES = [
  {
    title: (
      <>
        T-Money ↔ Flooz,
        <br />
        <em>chap chap.</em>
      </>
    ),
    text: 'Envoyez de l’argent d’un réseau à l’autre en quelques secondes, dans les deux sens.',
    art: 'cards',
  },
  {
    title: (
      <>
        Frais clairs,
        <br />
        <em>avant d’envoyer.</em>
      </>
    ),
    text: 'Vous voyez les frais et le montant reçu avant de confirmer avec votre PIN.',
    art: 'fee',
  },
  {
    title: (
      <>
        Suivi en direct,
        <br />
        <em>remboursé si besoin.</em>
      </>
    ),
    text: 'Chaque étape est suivie. Si l’envoi échoue, vous êtes remboursé automatiquement.',
    art: 'track',
  },
] as const;

export function Onboarding() {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);

  const finish = () => {
    localStorage.setItem(ONBOARDING_KEY, '1');
    navigate('/connexion');
  };
  const go = (i: number) => {
    const el = track.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className={s.onboarding}>
      <div className={s.skipRow}>
        <span className={s.wordmark}>
          Vira<b>Chap</b>
        </span>
        <Button variant="ghost" size="sm" onClick={finish}>
          Passer
        </Button>
      </div>
      <div
        ref={track}
        className={s.slides}
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {SLIDES.map((sl, i) => (
          <section key={i} className={s.slide} aria-roledescription="diapositive" aria-label={`${i + 1} sur ${SLIDES.length}`}>
            <div className={cx(s.art, s[`art-${sl.art}`])} aria-hidden>
              {sl.art === 'cards' && (
                <>
                  <div className={cx(s.artCard, s.artT)}>
                    <NetworkBadge network="TMONEY" variant="outline" size="sm" />
                    <b>T-Money</b>
                  </div>
                  <div className={cx(s.artCard, s.artF)}>
                    <NetworkBadge network="FLOOZ" variant="outline" size="sm" />
                    <b>Flooz</b>
                  </div>
                  <div className={s.artSwap}>⇅</div>
                </>
              )}
              {sl.art === 'fee' && (
                <div className={s.artReceipt}>
                  <span>Montant</span>
                  <b>10 000 FCFA</b>
                  <span>Frais</span>
                  <b>100 FCFA</b>
                  <hr />
                  <span>Il recevra</span>
                  <b className={s.lime}>10 000 FCFA</b>
                </div>
              )}
              {sl.art === 'track' && (
                <div className={s.artSteps}>
                  {['Débit', 'Reçu', 'Envoi', 'Terminé'].map((t, j) => (
                    <span key={t} style={{ animationDelay: `${j * 160}ms` }}>
                      <i /> {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <h1 className={s.slideTitle}>{sl.title}</h1>
            <p className={s.slideText}>{sl.text}</p>
          </section>
        ))}
      </div>
      <div className={s.onboardingFooter}>
        <div className={s.dots} role="tablist" aria-label="Diapositives">
          {SLIDES.map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Diapositive ${i + 1}`}
              className={cx(s.dot, i === index && s.dotActive)}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <Button size="lg" block iconRight={<ArrowRight />} onClick={() => (index < SLIDES.length - 1 ? go(index + 1) : finish())}>
          {index < SLIDES.length - 1 ? 'Suivant' : 'Commencer'}
        </Button>
      </div>
    </div>
  );
}
