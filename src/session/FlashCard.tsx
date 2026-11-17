// Une carte de révision (bloc Révision de la séance, façon Anki) : le recto (l'écran d'une leçon vue), on cherche dans
// sa tête, puis le verso (la phrase à retenir) ; on se note soi-même et FSRS fixe le prochain rendez-vous.
import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle } from 'react-native-reanimated';
import type { Instrument, Rating } from '../content/types';
import { cardBack, type Card } from '../content/cards';
import { AnimatedPressable, usePress } from '../components/motion';
import { announce } from '../a11y';
import { colors, curve, partColor, radius, type } from '../theme';

const GRADES: { rating: Rating; label: string; color: string; hint: string }[] = [
  { rating: 1, label: 'À revoir', color: colors.danger, hint: 'demain' },
  { rating: 2, label: 'Difficile', color: colors.warn, hint: 'bientôt' },
  { rating: 3, label: 'Bien', color: colors.accent, hint: 'plus tard' },
  { rating: 4, label: 'Facile', color: colors.success, hint: 'bien plus tard' },
];

function Grade({ g, onPress }: { g: (typeof GRADES)[number]; onPress: () => void }) {
  const { p, onPressIn, onPressOut } = usePress();
  const sink = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.06 * p.get() }] }));
  return (
    <AnimatedPressable onPress={onPress} onPressIn={onPressIn} onPressOut={onPressOut} accessibilityRole="button"
      accessibilityLabel={`${g.label} : la carte revient ${g.hint}`} style={[styles.grade, { backgroundColor: g.color }, sink]}>
      <Text style={styles.gradeText}>{g.label}</Text>
    </AnimatedPressable>
  );
}

export function FlashCard({ card, instrument, onGraded }: { card: Card; instrument: Instrument; onGraded: (rating: Rating) => void }) {
  const [shown, setShown] = useState(false);
  const reveal = usePress();
  const sink = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.04 * reveal.p.get() }] }));
  const back = cardBack(card, instrument);
  return (
    <ScrollView contentContainerStyle={styles.pad} showsVerticalScrollIndicator={false}>
      <Text style={[styles.tag, { color: partColor.revision }]}>Carte à retenir</Text>
      <View style={styles.card}>
        <Text style={type.small}>{card.lessonTitle}</Text>
        <Text style={styles.front}>{card.front}</Text>
        <Text style={type.small}>Que retiens-tu de cet écran ? Cherche dans ta tête, puis retourne la carte.</Text>
        {shown ? (
          <Animated.View entering={FadeInDown.duration(240)} style={styles.back}>
            <View style={[styles.rule, { backgroundColor: partColor.revision }]} />
            <Text style={styles.backText}>{back}</Text>
          </Animated.View>
        ) : null}
      </View>
      {shown ? (
        <Animated.View entering={FadeInDown.duration(240).delay(80)} style={styles.grades}>
          <Text style={type.small}>{'Tu t\'en souvenais ?'}</Text>
          <View style={styles.gradeRow}>
            {GRADES.map((g) => <Grade key={g.rating} g={g} onPress={() => onGraded(g.rating)} />)}
          </View>
        </Animated.View>
      ) : (
        <AnimatedPressable onPress={() => { setShown(true); announce(back); }} onPressIn={reveal.onPressIn} onPressOut={reveal.onPressOut}
          accessibilityRole="button" style={[styles.reveal, sink]}>
          <Text style={styles.revealText}>Retourner la carte</Text>
        </AnimatedPressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 20, gap: 16 },
  tag: { fontSize: 13, fontWeight: '800' },
  card: { backgroundColor: colors.card, borderRadius: radius.card, ...curve, padding: 22, gap: 10 },
  front: { fontSize: 24, fontWeight: '800', letterSpacing: -0.3, color: colors.ink },
  back: { gap: 12, marginTop: 6 },
  rule: { height: 3, width: 36, borderRadius: radius.capsule },
  backText: { fontSize: 19, lineHeight: 27, fontWeight: '700', color: colors.ink },
  reveal: { minHeight: 56, borderRadius: radius.capsule, ...curve, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  revealText: { fontSize: 17, fontWeight: '800', color: colors.onPrimary },
  grades: { gap: 10 },
  gradeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grade: { flexGrow: 1, flexBasis: '45%', minHeight: 48, borderRadius: radius.capsule, ...curve, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  gradeText: { fontSize: 15, fontWeight: '800', color: colors.onFill },
});
