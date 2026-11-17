// Séance 0.27.0 : cinq blocs (révision SRS avec cartes, entendre, rythme, trouver, rejouer), la tonique jouée une
// seule fois, l'horloge interne, la difficulté réglée par l'XP de chaque domaine, des angles variés.
import { TEMPLATES, templateById } from '../src/content/templates';
import { DEEP_LESSONS } from '../src/content/deep';
import { CARDS, CARD_ITEM, cardById } from '../src/content/cards';
import { areaOf, skillOf } from '../src/content/skills';
import { generate } from '../src/engine/generators';
import { scoreAnswer, scoreClock } from '../src/engine/scoring';
import { areaReach, buildWorkout, levelFor } from '../src/engine/workout';
import { maxDifficulty } from '../src/engine/difficulty';
import { mulberry32 } from '../src/engine/rng';
import { newCompetence, review } from '../src/engine/fsrs';
import { Mixer, SR } from '../src/audio/mixer';
import { migrate } from '../src/store/migrate';
import { mergeStates } from '../src/store/mergeState';
import type { LessonProgress } from '../src/engine/cursus';
import type { CompetenceState, Variant } from '../src/content/types';

const NOW = Date.parse('2026-11-17T10:00:00Z');
const prog = (seen: string[]): LessonProgress => ({ seen, done: seen, confirmed: [], doneDay: {}, practiceDays: {} });
const wk = (p: LessonProgress, o: Partial<Parameters<typeof buildWorkout>[0]> = {}) => buildWorkout({
  templates: TEMPLATES, competences: {}, progress: p, minutes: 20, instrument: 'piano', hasInstrument: true, canSing: true, now: NOW, today: '2026-11-17', seed: 5, ...o,
});
const upTo = (id: string) => DEEP_LESSONS.slice(0, DEEP_LESSONS.findIndex((l) => l.id === id) + 1).map((l) => l.id);
const ALL = DEEP_LESSONS.map((l) => l.id);

describe('la tonique en mémoire', () => {
  const t = templateById('OR-2-20');
  test('la tonique ne sonne qu\'une fois : seulement avant la 1re note, sans bourdon ni cadence', () => {
    for (let s = 0; s < 20; s++) {
      const v = generate(t, undefined, s, { instrument: 'piano', level: 2 });
      expect(v.drone).toBeNull();
      expect(v.referenceTonic).toBe(false);
      if (v.expected.kind !== 'quiz') throw new Error('quiz attendu');
      const [first, ...rest] = v.expected.items;
      expect(first.intro).toEqual([{ midi: v.tonic, start: 0, dur: 2 }]);
      for (const it of rest) { expect(it.intro).toBeUndefined(); expect(it.referenceTonic).toBeFalsy(); }
      // jamais deux fois la même note d'affilée, et chaque réponse fait partie des choix
      v.expected.items.forEach((it, i) => {
        if (i) expect(it.answerId).not.toBe(v.expected.kind === 'quiz' && v.expected.items[i - 1].answerId);
        expect(it.choices.map((c) => c.id)).toContain(it.answerId);
      });
    }
  });
  test('en degrés au début, en intervalles depuis la tonique ensuite ; la note jouée correspond à la réponse', () => {
    const deg = generate(t, { noms: 'degres' }, 3, { instrument: 'piano', level: 1 });
    const itv = generate(t, { noms: 'intervalles' }, 3, { instrument: 'piano', level: 3 });
    if (deg.expected.kind !== 'quiz' || itv.expected.kind !== 'quiz') throw new Error('quiz attendu');
    expect(deg.expected.items[0].choices.map((c) => c.label)).toEqual(['1', '2', '3', '4', '5']);
    for (const it of itv.expected.items) {
      expect(it.layout).toBe('collier');
      expect(it.stimulus[0].midi - itv.tonic).toBe(Number(it.answerId));
    }
  });
  test('le niveau élargit le choix et allonge la série', () => {
    const at = (level: number) => generate(t, { noms: 'intervalles' }, 1, { instrument: 'piano', level });
    const q = (v: Variant) => (v.expected.kind === 'quiz' ? v.expected.items : []);
    expect(q(at(0))[0].choices.length).toBeLessThan(q(at(4))[0].choices.length);
    expect(q(at(0)).length).toBeLessThan(q(at(4)).length);
  });
});

describe('l\'horloge interne', () => {
  const t = templateById('RY-1-11');
  const v = generate(t, undefined, 2, { instrument: 'piano', level: 1 });
  const beatMs = 60000 / v.tempo;
  if (v.expected.kind !== 'clock') throw new Error('horloge attendue');
  const e = v.expected;
  const taps = (f: (b: number) => number) => Array.from({ length: e.beats }, (_, b) => f(b));
  test('le clic se tait sur une fenêtre de mesures entières, puis revient pour une mesure', () => {
    expect(v.clickSilent).toEqual([e.silentFrom, e.silentTo]);
    expect((e.silentTo - e.silentFrom) % (v.perBar ?? 4)).toBe(0);
    expect(e.beats - e.silentTo).toBe(v.perBar);
    expect(v.simultaneous && v.clickDuringCapture).toBe(true);
  });
  test('tempo tenu : réussi ; parti trop vite pendant le silence : raté, avec l\'avance au retour du clic', () => {
    expect(scoreAnswer(t, v, { kind: 'taps', tMs: taps((b) => b * beatMs + 12) }).success).toBe(true);
    // 8 % plus rapide pendant le silence : la frappe arrive en avance au retour du clic
    const fast = taps((b) => (b <= e.silentFrom ? b * beatMs : (e.silentFrom + (b - e.silentFrom) * 0.92) * beatMs));
    const r = scoreClock(e, fast, { tempo: v.tempo, tolMs: t.tolerances.ms });
    expect(r.driftMs!).toBeLessThan(-100);
    expect(r.errors[0].message).toMatch(/en avance/);
    expect(scoreAnswer(t, v, { kind: 'taps', tMs: fast }).success).toBe(false);
  });
  test('s\'arrêter quand le clic se tait ne compte pas comme tenir le tempo', () => {
    const r = scoreAnswer(t, v, { kind: 'taps', tMs: taps((b) => b * beatMs).filter((_, b) => b < e.silentFrom) });
    expect(r.success).toBe(false);
    expect(r.errors[0].message).toMatch(/retour du clic/);
  });
  test('la piste de clic se tait vraiment sur la fenêtre demandée', () => {
    const { data } = new Mixer().renderClickTrack(12, 120, 4, [4, 8]);
    const energy = (b0: number, b1: number) => { let s = 0; for (let i = Math.round(b0 * 0.5 * SR); i < Math.round(b1 * 0.5 * SR); i++) s += data[i] * data[i]; return s; };
    expect(energy(4.3, 8)).toBeLessThan(1e-6);
    expect(energy(0, 1)).toBeGreaterThan(0.01);
    expect(energy(8, 9)).toBeGreaterThan(0.01);
  });
});

describe('les blocs de la séance', () => {
  test('dès la leçon sur la mesure, un bloc rythme : dictée, horloge interne, pulsation…', () => {
    const ids = new Set<string>();
    for (let seed = 0; seed < 12; seed++) for (const x of wk(prog(['fondations', 'mesure']), { seed }).items.filter((y) => y.wpart === 'rythme')) ids.add(x.templateId);
    expect(ids.has('RY-1-11')).toBe(true);
    expect(ids.has('RY-1-05')).toBe(true);
    for (const id of ids) expect(templateById(id).domain).toBe('rythme');
    expect(wk(prog(['fondations'])).items.some((x) => x.wpart === 'rythme')).toBe(false);
  });
  test('l\'oreille travaille plusieurs angles chaque jour, et fait le tour du domaine en quelques jours', () => {
    const skills = new Set<string>();
    const ids = new Set<string>();
    // huit jours de suite : ce qui a été travaillé la veille (révision FSRS) passe derrière le lendemain
    let comps: Record<string, CompetenceState> = {};
    for (let day = 0; day < 8; day++) {
      const now = NOW + day * 86_400_000;
      const ear = wk(prog(upTo('accords_gamme')), { seed: day, now, competences: comps }).items.filter((x) => x.wpart === 'oreille');
      // plusieurs angles dans chaque séance, pas une seule compétence répétée
      expect(new Set(ear.map((x) => skillOf(templateById(x.templateId)))).size).toBeGreaterThanOrEqual(3);
      for (const x of ear) {
        const k = skillOf(templateById(x.templateId));
        skills.add(k); ids.add(x.templateId);
        comps = { ...comps, [k]: review(comps[k] ?? { ...newCompetence(k, 'oreille'), key: k }, 3, now) };
      }
    }
    for (const k of ['intervalles_oreille', 'couleur_accords', 'grilles_oreille', 'tonique']) expect(skills).toContain(k);
    expect(ids.has('OR-2-20')).toBe(true);
  });
  test('trouver et rejouer : au micro avec l\'instrument, accords compris', () => {
    const plan = wk(prog(upTo('accords')), { hasInstrument: true });
    expect(templateById('TE-2-05').inputs).toContain('micro');
    for (const x of plan.items.filter((y) => y.wpart === 'mapping')) expect(x.input).toBe('micro');
  });
});

describe('la difficulté suit l\'XP du domaine, à des niveaux variés', () => {
  test('plus d\'XP dans un domaine : des exercices plus difficiles dans ce domaine seulement', () => {
    const t = templateById('OR-3-05');
    const avg = (xp: Record<string, number>) => { const r = mulberry32(1); let s = 0; for (let k = 0; k < 200; k++) s += levelFor(t, xp, r); return s / 200; };
    expect(avg({})).toBeLessThan(0.5);
    expect(avg({ oreille: 3600 })).toBeGreaterThan(maxDifficulty(t) - 1);
    expect(avg({ rythme: 3600 })).toBeLessThan(0.5);
    expect(areaReach(0)).toBe(0);
    expect(areaReach(1000)).toBeGreaterThan(areaReach(300));
  });
  test('les blocs portent un niveau tiré de l\'XP ; la révision garde l\'escalier de chaque exercice', () => {
    const lv = (xp: Record<string, number>) => {
      const plan = wk(prog(upTo('accords_gamme')), { xpByArea: xp });
      for (const x of plan.items.filter((y) => y.wpart === 'revision')) expect(x.level).toBeUndefined();
      const ear = plan.items.filter((y) => y.wpart === 'oreille');
      for (const x of ear) expect(areaOf(templateById(x.templateId))).toBe('oreille');
      return ear.reduce((a, x) => a + (x.level ?? 0), 0) / ear.length;
    };
    expect(lv({ oreille: 3000 })).toBeGreaterThan(lv({}) + 0.8);
  });
  test('niveaux variés : à XP égale, pas toujours le même niveau', () => {
    const levels = new Set<number>();
    for (let seed = 0; seed < 8; seed++) for (const x of wk(prog(upTo('accords_gamme')), { seed, xpByArea: { oreille: 1000 } }).items.filter((y) => y.wpart === 'oreille')) levels.add(x.level!);
    expect(levels.size).toBeGreaterThan(1);
  });
});

describe('révision : les cartes des leçons, en répétition espacée', () => {
  test('chaque « à retenir » d\'une leçon devient une carte, identifiant unique', () => {
    expect(CARDS.length).toBeGreaterThan(100);
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
    for (const c of CARDS) { expect(c.back.length).toBeGreaterThan(5); expect(cardById(c.id)).toBe(c); }
  });
  test('sans carte encore vue : 3 nouvelles au plus, des leçons vues, en tête de la révision', () => {
    const plan = wk(prog(['fondations', 'gamme_majeure']));
    const cards = plan.items.filter((x) => x.card);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(3);
    for (const c of cards) { expect(['fondations', 'gamme_majeure']).toContain(cardById(c.card!)!.lesson); expect(c.templateId).toBe(CARD_ITEM); expect(c.wpart).toBe('revision'); }
    const firstRev = plan.items.findIndex((x) => x.wpart === 'revision');
    expect(plan.items[firstRev].card).toBeDefined();
  });
  test('les cartes dues passent avant les nouvelles ; une carte pas encore due attend', () => {
    const [a, b, c] = CARDS.filter((x) => x.lesson === 'fondations');
    const card = (due: number): CompetenceState => ({ ...review({ ...newCompetence('x', 'theorie'), key: 'x' }, 3, NOW - 5 * 86_400_000), due });
    const plan = wk(prog(['fondations']), { cards: { [a.id]: card(NOW + 86_400_000), [b.id]: card(NOW - 1000), [c.id]: card(NOW - 2 * 86_400_000) } });
    const ids = plan.items.filter((x) => x.card).map((x) => x.card);
    expect(ids.slice(0, 2)).toEqual([c.id, b.id]);
    expect(ids).not.toContain(a.id);
  });
  test('une carte réservée à la guitare ne vient pas au piano', () => {
    const only = CARDS.filter((c) => c.only === 'guitare').map((c) => c.id);
    for (let seed = 0; seed < 5; seed++) for (const x of wk(prog(ALL), { seed, instrument: 'piano' }).items) if (x.card) expect(only).not.toContain(x.card);
  });
});

describe('sauvegarde v8', () => {
  test('l\'XP par domaine est estimée depuis l\'XP totale, au prorata des révisions de chaque domaine', () => {
    const c = (key: string, reps: number) => ({ key, conceptId: key, domain: 'oreille', stability: 2, difficulty: 5, lastReview: 1, due: 2, reps, lapses: 0, tempoCible: null });
    const s = migrate({ xpTotal: 1000, competences: { intervalles_oreille: c('intervalles_oreille', 6), pulsation: c('pulsation', 2) } }, 7);
    const xp = s.xpByArea as Record<string, number>;
    expect(xp.oreille).toBe(600);
    expect(xp.rythme).toBe(200);
    expect(s.cards).toEqual({});
    expect(migrate({ xpTotal: 0 }, 7).xpByArea).toEqual({});
  });
  test('deux appareils : l\'XP par domaine la plus haute, la carte révisée en dernier', () => {
    const k = (lastReview: number) => ({ lastReview, reps: 1 });
    const m = mergeStates({ xpByArea: { oreille: 50, rythme: 9 }, cards: { a: k(5), b: k(1) } }, { xpByArea: { oreille: 40, mains: 3 }, cards: { a: k(2), b: k(8) } });
    expect(m.xpByArea).toEqual({ oreille: 50, rythme: 9, mains: 3 });
    expect((m.cards as Record<string, { lastReview: number }>).a.lastReview).toBe(5);
    expect((m.cards as Record<string, { lastReview: number }>).b.lastReview).toBe(8);
  });
});
