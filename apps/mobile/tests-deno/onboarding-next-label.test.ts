/**
 * Giorgio's pick (2026-12-09, "We can use the word next"): the intro cards' button reads "Next" on every card, so the screen
 * after the cards is the only "Get started". Nothing else about the cards changes (their content and vignettes are a separate
 * design job).
 *
 *   cd apps/mobile/tests-deno && deno test onboarding-next-label.test.ts
 */
import { assert, assertFalse } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\{\s*\}/g, '');
const src = (p: string) => strip(SOURCES[p]);

Deno.test('the cards\' button reads Next on every card, the last included (no index-dependent label)', () => {
  const s = src('components/shell/onboarding/OnboardingPager.tsx');
  assert(s.includes('<Button label="Next" onPress={onNext} />'));
  assertFalse(s.includes("'Get started'"));
  assertFalse(/label=\{[^}]*LAST/.test(s), 'the label no longer depends on which card it is');
});

Deno.test('card 3\'s Next still goes to Get started, and the cards are marked seen', () => {
  const pager = src('components/shell/onboarding/OnboardingPager.tsx');
  // the last card's tap is onNext -> onFinish, as before
  // Sliding pager: the footer's Next is `next`, which on the last card (index >= LAST) calls onFinish()
  assert(/const next = \(\) => \{\s*if \(index >= LAST\) \{\s*onFinish\(\);\s*return;/.test(pager));
  assert(pager.includes('onNext={next}'));
  // Crossfade pager (Reduce Motion): going past the last card calls onFinish()
  assert(/if \(i > LAST\) \{\s*onFinish\(\);/.test(pager));
  const screen = src('app/onboarding.tsx');
  assert(screen.includes("router.replace('/get-started')"));
  assert(screen.includes('onFinish={toGetStarted}'));
  assert(screen.includes('markOnboardingSeen()'));
});

Deno.test('Get started keeps its heading: it is now the only "Get started"', () => {
  assert(src('components/shell/GetStarted.tsx').includes('<ScreenTitle>Get started</ScreenTitle>'));
});
