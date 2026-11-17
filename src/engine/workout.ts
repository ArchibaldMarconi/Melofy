// La séance du jour, à partir des leçons vues, dans l'ordre d'une vraie séance de musicien :
//  0. Échauffement (option, + 5 ou + 10 min) : la routine technique de la gamme du moment (engine/technique) ;
//  1. Révision (25 %), en répétition espacée (SRS) : les cartes des leçons (façon Anki, l'élève se note), les
//     révisions dues (quiz et exercices, une carte FSRS par compétence), la pratique des leçons pas encore
//     consolidées, puis la confirmation d'une leçon quand elle est prête ;
//  2. Entendre (25 %) : intervalles mélodiques et harmoniques, accords, grilles, et la tonique jouée une seule fois ;
//  3. Rythme (15 %) : dictée rythmique, horloge interne (le clic se tait), pulsation, lecture, perroquet rythmique ;
//  4. Trouver (15 %) : l'appli montre une note ou un accord, on le joue, le micro valide et on enchaîne ;
//  5. Rejouer (20 %) : l'appli joue une phrase ou un lick, on la rejoue, le micro dit si c'est juste ;
//  6. Créer (environ une minute) : improviser sur un accompagnement, avec une consigne simple.
// Hors révision, chaque bloc pioche plusieurs ANGLES de son domaine (une compétence par angle) et la difficulté de
// chaque exercice suit l'XP gagnée dans son domaine (oreille, rythme, sur l'instrument, lecture), à des niveaux
// variés d'un exercice à l'autre. Les leçons bornent toujours : aucun exercice n'entre si sa leçon n'a pas été vue,
// et un niveau ne change que la difficulté, jamais la matière. Tout se joue dans la TONALITÉ DU JOUR quand l'élève
// connaît les armures. La situation de l'élève (instrument, voix) décide de la façon de répondre : au micro sur le
// vrai instrument, ou à l'écran ; sans voix, pas d'exercice chanté.
import type { CompetenceState, ExerciseTemplate, Instrument, Params, PlanItem, WorkoutPart } from '../content/types';
import { DEEP_LESSONS } from '../content/deep';
import { LADDERS, type LadderPart } from '../content/ladders';
import { mulberry32, pick, type Rng } from './rng';
import { generate } from './generators';
import { estimateSeconds } from './duration';
import { lessonSeen, practiceOf, templateAvailable, type LessonProgress } from './cursus';
import { KEY_LABEL, VARIED_KEYS } from './music';
import { currentTechScale, techniquePicks } from './technique';
import { partOf } from './balance';
import { dueOfTemplate, lastReviewOfTemplate, practicedTemplate } from './srs';
import { maxDifficulty } from './difficulty';
import { levelFromXp } from './xp';
import { areaOf, skillOf } from '../content/skills';
import { CARD_ITEM, cardsFor } from '../content/cards';

export const PART_SHARES: Record<Exclude<WorkoutPart, 'technique' | 'creer'>, number> = { revision: 0.25, oreille: 0.25, rythme: 0.15, mapping: 0.15, perroquet: 0.2 };
export const PART_ORDER: WorkoutPart[] = ['technique', 'revision', 'oreille', 'rythme', 'mapping', 'perroquet', 'creer'];
export const PART_LABEL: Record<WorkoutPart, string> = {
  technique: 'Échauffement', revision: 'Révision', oreille: 'Entendre', rythme: 'Rythme', mapping: 'Trouver', perroquet: 'Rejouer', creer: 'Créer',
};
export const PART_LINE: Record<WorkoutPart, string> = {
  technique: 'La routine de ta gamme du moment, au métronome.',
  revision: 'Tes cartes et ce qui doit revenir aujourd\'hui, au bon moment pour ne pas l\'oublier.',
  oreille: 'Intervalles, accords, grilles, et la tonique gardée en tête.',
  rythme: 'Dictée rythmique et horloge interne : tenir le tempo, même en silence.',
  mapping: 'L\'appli montre, tu joues : elle t\'écoute et enchaîne.',
  perroquet: 'L\'appli joue, tu rejoues : de l\'oreille aux doigts.',
  creer: 'Improviser sur un accompagnement, avec une consigne.',
};

/** cartes de révision : durée estimée d'une carte, nouvelles cartes au plus par séance, part de la révision */
const CARD_S = 20;
const NEW_CARDS = 3;
const CARD_SHARE = 0.35;

/** niveau d'un domaine d'après son XP : mêmes paliers que le niveau joueur (0, 100, 300, 600, 1 000 XP…) */
export const areaLevel = (xp: number) => levelFromXp(Math.max(0, xp)).level;
/** part de la progression atteinte dans un domaine : 0 au départ, 1 au niveau 9 (3 600 XP dans ce domaine) */
export const areaReach = (xp: number) => Math.min(1, (areaLevel(xp) - 1) / 8);

/**
 * Difficulté d'un exercice de séance : la part atteinte dans son domaine, reportée sur sa propre progression, puis
 * un cran plus bas ou plus haut de temps en temps : des niveaux variés, pas une seule marche répétée.
 */
export function levelFor(t: ExerciseTemplate, xpByArea: Record<string, number> | undefined, r: Rng): number {
  const max = maxDifficulty(t);
  const target = Math.round(areaReach(xpByArea?.[areaOf(t)] ?? 0) * max);
  return Math.max(0, Math.min(max, target + pick(r, [-1, 0, 0, 0, 1])));
}

/** exercices de création, du plus avancé au plus simple */
const CREATE_TEMPLATES = ['IM-5-02', 'IM-4-02', 'IM-3-02', 'IM-2-04', 'IM-2-03', 'IM-2-02', 'IM-1-02', 'IM-1-03'];

/**
 * Tonalité du jour : la tonalité par défaut de l'instrument tant que les armures ne sont pas vues ; ensuite, une
 * tonalité qui change chaque jour (do, sol, fa, ré), puis toutes celles des exercices une fois le cycle des quintes vu.
 */
export function themeOf(p: LessonProgress, instrument: Instrument, seed: number): { key: string; label: string } {
  const keys = lessonSeen('quintes', p) ? VARIED_KEYS : lessonSeen('armure', p) ? ['C', 'G', 'F', 'D'] : null;
  if (!keys) return { key: 'auto', label: `${instrument === 'guitare' ? 'la' : 'do'} majeur` };
  const key = keys[seed % keys.length];
  return { key, label: `${KEY_LABEL[key]} majeur` };
}

export interface WorkoutInput {
  templates: ExerciseTemplate[];
  competences: Record<string, CompetenceState>;
  progress: LessonProgress;
  minutes: number;
  techniqueMinutes?: 0 | 5 | 10;
  instrument: Instrument;
  hasInstrument: boolean;
  canSing: boolean;
  now: number;
  today: string;
  seed: number;
  avgTimeS?: Record<string, number>;
  techProgress?: Record<string, { step: number; tempo: number }>;
  /** XP gagnée par domaine : elle règle la difficulté des blocs (pas de la révision) */
  xpByArea?: Record<string, number>;
  /** cartes de révision des leçons déjà vues (FSRS) */
  cards?: Record<string, CompetenceState>;
}

export interface WorkoutPlan {
  items: PlanItem[];
  totalS: number;
  estimatedS: number;
  /** aucune leçon vue : il faut commencer par une leçon */
  needsLesson: boolean;
  /** tonalité du jour (entendre, rythme, trouver, rejouer, créer) */
  theme?: { key: string; label: string };
}

const LADDER_TEMPLATES = new Set(Object.values(LADDERS).flat().map((e) => e.templateId));
const TECH_GENERATORS = new Set(['position_scale', 'position_arpeggio', 'one_string_scale', 'five_finger', 'hands_together']);

export function buildWorkout(inp: WorkoutInput): WorkoutPlan {
  const r: Rng = mulberry32(inp.seed);
  const seed = () => Math.floor(r() * 2 ** 31);
  const total = inp.minutes * 60;
  const byId = new Map(inp.templates.map((t) => [t.id, t]));
  const p = inp.progress;
  const seen = DEEP_LESSONS.filter((l) => lessonSeen(l.id, p));
  if (!seen.length && !p.unlockAll) return { items: [], totalS: total, estimatedS: 0, needsLesson: true };

  const voiceOk = (t: ExerciseTemplate) => inp.canSing || t.mechanic !== 'chanter';
  const fits = voiceOk;
  const inputFor = (t: ExerciseTemplate, part: WorkoutPart): 'micro' | 'ecran' => {
    const wantsInstrument = part === 'mapping' || part === 'perroquet' || part === 'technique' || (part === 'revision' && partOf(t) === 2);
    return inp.hasInstrument && wantsInstrument && t.inputs.includes('micro') ? 'micro' : 'ecran';
  };
  const est = (t: ExerciseTemplate, params: Params | undefined, s: number, level?: number) => {
    const learned = inp.avgTimeS?.[t.id];
    if (learned) return learned;
    return Math.round(estimateSeconds(t, generate(t, params, s, { instrument: inp.instrument, level }), { firstTime: !practicedTemplate(t, inp.competences) }));
  };
  const make = (t: ExerciseTemplate, part: WorkoutPart, block: PlanItem['block'], params?: Params, extra: Partial<PlanItem> = {}): PlanItem => {
    const s = seed();
    return { templateId: t.id, seed: s, block, params, wpart: part, input: inputFor(t, part), estS: est(t, params, s, extra.level), ...extra };
  };
  const sum = (xs: PlanItem[]) => xs.reduce((a, x) => a + (x.estS ?? 0), 0);
  // la difficulté des blocs suit l'XP du domaine ; la révision garde l'escalier propre à chaque exercice
  const leveled = (t: ExerciseTemplate) => levelFor(t, inp.xpByArea, r);
  const used = new Map<string, number>();
  const take = (it: PlanItem) => { used.set(it.templateId, (used.get(it.templateId) ?? 0) + 1); return it; };
  const lastSeen = (t: ExerciseTemplate) => lastReviewOfTemplate(t, inp.competences);
  const dueOf = (t: ExerciseTemplate) => dueOfTemplate(t, inp.competences, inp.now);
  const available = (t: ExerciseTemplate) => templateAvailable(t, p).ok && fits(t);
  const lessonIndex = (id: string) => DEEP_LESSONS.findIndex((l) => l.id === id);
  const theme = themeOf(p, inp.instrument, inp.seed);
  // la tonalité du jour, sauf quand l'échelle de la leçon fixe déjà la sienne (contenu de la leçon)
  const themed = (params?: Params): Params | undefined => (theme.key === 'auto' || params?.tonalite !== undefined || params?.tonalites !== undefined ? params : { ...(params ?? {}), tonalite: theme.key });

  // ---------- 1. Révision et validation ----------
  const rev: PlanItem[] = [];
  const revBudget = total * PART_SHARES.revision;
  // cartes des leçons vues (façon Anki) : les cartes dues d'abord, la plus en retard en tête ; puis quelques nouvelles,
  // dans l'ordre du cursus. Elles ouvrent la révision : la mémoire se réveille avant les exercices.
  const cardPool = cardsFor(inp.instrument).filter((c) => lessonSeen(c.lesson, p) || p.unlockAll);
  const dueCards = cardPool.filter((c) => (inp.cards?.[c.id]?.reps ?? 0) > 0 && inp.cards![c.id].due <= inp.now)
    .sort((a, b) => inp.cards![a.id].due - inp.cards![b.id].due);
  const newCards = cardPool.filter((c) => !(inp.cards?.[c.id]?.reps)).slice(0, NEW_CARDS);
  const cards: PlanItem[] = [];
  for (const c of [...dueCards, ...newCards]) {
    if (sum(cards) + CARD_S > revBudget * CARD_SHARE) break;
    cards.push({ templateId: CARD_ITEM, seed: 0, block: 'carte', wpart: 'revision', input: 'ecran', card: c.id, estS: CARD_S });
  }
  // confirmation prête (une par séance) : chaque exercice de pratique réussi 2 fois sur 2 jours ; sans voix, le chant ne bloque pas
  const ready = DEEP_LESSONS.find((l) => p.done.includes(l.id) && !p.confirmed.includes(l.id) && (p.doneDay?.[l.id] ?? '') !== inp.today
    && practiceOf(l, inp.instrument).every((x) => { const t = byId.get(x.templateId); return (t && !voiceOk(t)) || new Set(p.practiceDays?.[x.templateId] ?? []).size >= 2; }));
  let confirmation: PlanItem | null = null;
  if (ready) {
    const v = inp.instrument === 'guitare' && ready.guitarValidation ? ready.guitarValidation : ready.validation;
    const t = byId.get(v.templateId);
    if (t) confirmation = take(make(t, 'revision', 'confirmation', v.params, { confirmLesson: ready.id }));
  }
  // application : les exercices de pratique des leçons vues pas encore confirmées, la plus récente d'abord
  const pending = seen.filter((l) => !p.confirmed.includes(l.id)).sort((a, b) => lessonIndex(b.id) - lessonIndex(a.id));
  for (const l of pending) {
    for (const x of practiceOf(l, inp.instrument)) {
      if (sum(rev) + sum(cards) >= revBudget * 0.6) break;
      const t = byId.get(x.templateId);
      if (!t || !voiceOk(t) || used.has(t.id)) continue;
      if (new Set(p.practiceDays?.[t.id] ?? []).size >= 2 && (p.practiceDays?.[t.id] ?? []).includes(inp.today)) continue;
      rev.push(take(make(t, 'revision', 'application', x.params)));
    }
  }
  // révisions dues (SRS), puis consolidation des notions des leçons vues les moins pratiquées
  const revPool = inp.templates.filter((t) => available(t) && !LADDER_TEMPLATES.has(t.id) && !TECH_GENERATORS.has(t.generator) && t.mechanic !== 'jeu_libre');
  const fill = (budget: number, list: PlanItem[]) => {
    for (let guard = 0; guard < 30 && sum(list) + sum(cards) + (confirmation?.estS ?? 0) < budget * 0.92; guard++) {
      const cands = revPool.filter((t) => (used.get(t.id) ?? 0) < 1)
        .sort((a, b) => (dueOf(a) ?? Infinity) - (dueOf(b) ?? Infinity) || Number(!!a.optionnel) - Number(!!b.optionnel) || lastSeen(a) - lastSeen(b));
      if (!cands.length) break;
      const t = dueOf(cands[0]) !== null ? cands[0] : pick(r, cands.slice(0, 3));
      list.push(take(make(t, 'revision', dueOf(t) !== null ? 'revision' : 'consolidation', t.params.questions !== undefined ? { questions: 4 } : undefined)));
    }
  };
  fill(revBudget, rev);

  // ---------- 2 à 5. Entendre, rythme, trouver, rejouer ----------
  // ---------- 5. Créer : environ une minute de musique libre, avec une consigne (pris sur le temps de « rejouer ») ----------
  const createT = CREATE_TEMPLATES.map((id) => byId.get(id)).filter((t): t is ExerciseTemplate => !!t && available(t)).slice(0, 2);
  const create: PlanItem[] = [];
  if (createT.length) {
    const t = createT[inp.seed % createT.length];
    create.push(take(make(t, 'creer', 'creer', themed(t.generator === 'free_play' ? { duree_s: 60 } : undefined), { level: leveled(t) })));
  }

  const ladderPart = (part: LadderPart): PlanItem[] => {
    const budget = total * PART_SHARES[part] - (part === 'perroquet' ? sum(create) : 0);
    const entries = LADDERS[part]
      .filter((e) => lessonSeen(e.lesson, p) || p.unlockAll)
      .map((e) => ({ e, t: byId.get(e.templateId) as ExerciseTemplate }))
      .filter((x) => !!x.t && fits(x.t))
      .sort((a, b) => lessonIndex(a.e.lesson) - lessonIndex(b.e.lesson));
    const out: PlanItem[] = [];
    if (!entries.length) return out;
    const newest = Math.max(...entries.map((x) => lessonIndex(x.e.lesson)));
    // les angles du domaine : une compétence chacun (intervalles, accords, grilles, tonique, dictée, pulsation…),
    // avec ses lignes de la plus simple à la plus avancée
    const angles = new Map<string, typeof entries>();
    for (const x of entries) angles.set(skillOf(x.t), [...(angles.get(skillOf(x.t)) ?? []), x]);
    // d'abord UN angle de la leçon du jour (on pratique ce qu'on vient d'apprendre), puis tous les autres, les moins
    // travaillés récemment en tête : d'un jour à l'autre, la séance fait le tour du domaine
    const byAge = [...angles.keys()]
      .map((k) => ({ k, last: inp.competences[k]?.lastReview ?? 0, j: r() }))
      .sort((a, b) => a.last - b.last || a.j - b.j)
      .map((x) => x.k);
    const freshAngles = byAge.filter((k) => angles.get(k)!.some((x) => lessonIndex(x.e.lesson) === newest));
    const first = freshAngles.length ? freshAngles[0] : undefined;
    const order = first ? [first, ...byAge.filter((k) => k !== first)] : byAge;
    // dans un angle, une ligne tirée au sort : plutôt les lignes avancées quand l'XP du domaine est haute, et deux fois
    // plus souvent celles de la leçon du jour
    const pickLine = (list: typeof entries) => {
      const target = areaReach(inp.xpByArea?.[areaOf(list[0].t)] ?? 0) * (list.length - 1);
      const w = list.map((x, i) => Math.exp(-Math.abs(i - target)) * (lessonIndex(x.e.lesson) === newest ? 2 : 1));
      let k = r() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < list.length; i++) { k -= w[i]; if (k <= 0) return list[i]; }
      return list[list.length - 1];
    };
    const taken = new Set<(typeof entries)[number]>();
    // tour après tour, un exercice par angle, jusqu'à remplir le temps du bloc
    for (let round = 0; round < 4 && sum(out) < budget * 0.85; round++) {
      let added = false;
      for (const k of order) {
        if (sum(out) >= budget * 0.85) break;
        const list = angles.get(k)!.filter((x) => !taken.has(x));
        if (!list.length) continue;
        const x = pickLine(list);
        taken.add(x);
        const it = make(x.t, part, part, themed(x.e.params), { level: leveled(x.t) });
        if (sum(out) + (it.estS ?? 0) > budget * 1.35 && out.length) continue;
        out.push(take(it));
        added = true;
      }
      if (!added) break;
    }
    return out;
  };
  const ear = ladderPart('oreille');
  const rhythm = ladderPart('rythme');
  const map = ladderPart('mapping');
  const echo = ladderPart('perroquet');
  // une partie sans exercice encore (ex. pas de mapping au tout début) : son temps revient à la révision
  const spare = total - sum(cards) - sum(rev) - (confirmation?.estS ?? 0) - sum(ear) - sum(rhythm) - sum(map) - sum(echo) - sum(create);
  if (spare > 45) fill(revBudget + spare, rev);

  // ---------- 5. Technique (option) ----------
  const tech: PlanItem[] = [];
  if (inp.techniqueMinutes) {
    const sc = currentTechScale(p, inp.techProgress ?? {}, inp.instrument);
    if (sc) {
      const tp = inp.techProgress?.[sc.key] ?? { step: 0, tempo: 60 };
      for (const pk of techniquePicks(sc, tp.step, inp.techniqueMinutes, inp.instrument, inp.hasInstrument)) {
        const t = byId.get(pk.step.templateId);
        if (!t) continue;
        const params = pk.step.kind === 'tempo' ? { ...pk.step.params, tempo_cle: tp.tempo } : pk.step.params;
        tech.push(make(t, 'technique', 'technique', params, { tech: { scale: sc.key, stepIndex: pk.stepIndex, maxStep: pk.maxStep, kind: pk.step.kind, label: pk.step.label } }));
      }
    }
  }

  // assemblage : l'échauffement, les cartes puis la révision entrelacée (la confirmation à sa fin), entendre, rythme,
  // trouver, rejouer, créer
  const items = [
    ...tech, ...cards, ...interleave(rev, inp.templates), ...(confirmation ? [confirmation] : []),
    ...interleave(ear, inp.templates), ...rhythm, ...map, ...interleave(echo, inp.templates), ...create,
  ];
  return { items, totalS: total + (inp.techniqueMinutes ?? 0) * 60, estimatedS: sum(items), needsLesson: false, theme };
}

/** jamais plus de 2 exercices du même domaine d'affilée (l'attention retombe sur une longue série identique) */
export function interleave(items: PlanItem[], templates: ExerciseTemplate[], prefix: PlanItem[] = []): PlanItem[] {
  const dom = (i: PlanItem) => templates.find((t) => t.id === i.templateId)?.domain;
  const rest = [...items];
  const placed = [...prefix];
  const res: PlanItem[] = [];
  while (rest.length) {
    const n = placed.length;
    const blocked = n >= 2 && dom(placed[n - 1]) === dom(placed[n - 2]) ? dom(placed[n - 1]) : undefined;
    let idx = rest.findIndex((i) => dom(i) !== blocked);
    if (idx < 0) idx = 0;
    const it = rest.splice(idx, 1)[0];
    res.push(it);
    placed.push(it);
  }
  return res;
}
