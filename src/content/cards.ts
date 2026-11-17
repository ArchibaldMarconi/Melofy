// Cartes de révision du bloc Révision de la séance, façon Anki : chaque « à retenir » d'un écran de leçon devient une
// carte. Recto : l'écran (son titre) et sa leçon ; verso : la phrase à retenir. L'élève se note lui-même (à revoir,
// difficile, bien, facile) et FSRS décide quand la carte revient. Une carte n'existe que si sa leçon a été vue.
import { DEEP_LESSONS } from './deep';
import type { Instrument } from './types';

export interface Card {
  /** `leçon#titre de l'écran` : stable tant que l'écran garde son titre */
  id: string;
  lesson: string;
  lessonTitle: string;
  front: string;
  back: string;
  /** à retenir propre à la guitare, quand le manche se pense autrement que le clavier */
  guitarBack?: string;
  /** écran réservé à un instrument */
  only?: Instrument;
}

export const CARDS: Card[] = DEEP_LESSONS.flatMap((l) => l.screens.flatMap((sc) => (sc.keep
  ? [{ id: `${l.id}#${sc.title}`, lesson: l.id, lessonTitle: l.title, front: sc.title, back: sc.keep, guitarBack: sc.guitarKeep, only: sc.only }]
  : [])));

const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
export const cardById = (id: string) => BY_ID.get(id);

/** les cartes que voit cet instrument */
export const cardsFor = (instrument: Instrument) => CARDS.filter((c) => !c.only || c.only === instrument);

export const cardBack = (c: Card, instrument: Instrument) => (instrument === 'guitare' && c.guitarBack ? c.guitarBack : c.back);

/** identifiant de « l'exercice » d'une carte dans un programme de séance (ce n'est pas un gabarit) */
export const CARD_ITEM = 'CARTE';
