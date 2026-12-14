/**
 * Home without the small lines, around the draft (Giorgio, 2026-12-12; PRODUCT_RULES "The
 * rest of Home" and "The last of Home"; boards #call-lean-home-more / #call-lean-home-last).
 * The pure rules: which blocks the draft card draws, what is left of the Members card, when
 * the invite code is on Home at all, and the blockers card's one headline.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { preDraftBlocks, type PreDraftFlags } from '../lib/home/calmHome.ts';
import { preDraftCodeRow, preDraftMembersPlan, type MembersFacts } from '../lib/home/preDraftMembers.ts';
import { blockersCardCopy } from '../lib/game/autoStart.ts';
import { draftDateLine } from '../lib/home/homeCopy.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const card = SOURCES['components/home/PreDraftCard.tsx'];
const F = (o: Partial<PreDraftFlags>): PreDraftFlags => ({
  memberPostponed: false, noDate: false, countdown: false, date: false, starting: false, buttons: false, ...o,
});

Deno.test('the draft card: countdown, date, button. No tag, no order box, no "You pick 4th"', () => {
  assertEquals(preDraftBlocks(F({ countdown: true, date: true, buttons: true })), ['countdown', 'date', 'buttons']);
  assertEquals(preDraftBlocks(F({ countdown: true, date: true, starting: true })), ['countdown', 'date', 'starting']);
  for (const gone of ['PRE_DRAFT_TAG', 'roomOpenTag', 'DRAFT_ORDER_WAITING_TAG', 'managersProgressCaption', "case 'pick'"]) {
    assert(!card.includes(gone), `${gone} is still on the card`);
  }
});

Deno.test('nothing to draw, no card: a renewal still waiting for replies and for managers leaves no empty box', () => {
  assertEquals(preDraftBlocks(F({})), []);
  assert(card.includes('blocks.length > 0'), 'the card is not drawn around nothing');
});

Deno.test('the date says "Draft" itself, since the tag is gone', () => {
  assertEquals(draftDateLine('Mon, Dec 14 · 5:40 PM GMT'), 'Draft Mon, Dec 14 · 5:40 PM GMT');
  assert(card.includes('{keepTime(draftDateLine(dateLabel!))}'));
});

// ── Members ────────────────────────────────────────────────────────────────

const M = (o: Partial<MembersFacts>): MembersFacts => ({
  loading: false, waiting: false, joined: 4, minMembers: 4, capacity: 6, seatOpenable: true, ...o,
});

Deno.test('each open seat is a dashed circle; no header, and VoiceOver keeps "Members, 4 of 6 joined"', () => {
  assertEquals(preDraftMembersPlan(M({})), { openSeats: 2, line: null, spoken: 'Members, 4 of 6 joined', spokenLine: null });
  assert(!card.includes('<Text variant="headline">{MEMBERS_TITLE}</Text>') && !card.includes('sectionHeader'));
  assert(!card.includes('+{overflow}'), 'every open seat is drawn, not a "+N" disc');
});

Deno.test('waiting for managers: the circles count to the minimum, and one line says it', () => {
  assertEquals(preDraftMembersPlan(M({ waiting: true, joined: 3 })), {
    openSeats: 1, line: '4 needed to draft', spoken: 'Members', spokenLine: '3 joined · 4 needed to draft',
  });
});

Deno.test('no circle when no seat can be taken (the hour before the draft), and none before the members are read', () => {
  assertEquals(preDraftMembersPlan(M({ seatOpenable: false, joined: 5 })).openSeats, 0);
  assertEquals(preDraftMembersPlan(M({ loading: true, joined: 0 })), { openSeats: 0, line: null, spoken: 'Members', spokenLine: null });
  assertEquals(preDraftMembersPlan(M({ joined: 7 })).openSeats, 0, 'never negative');
});

// ── The invite code ────────────────────────────────────────────────────────

Deno.test('with Share the code stands alone beside it; with no Share there is no code row at all', () => {
  assertEquals(preDraftCodeRow('share', true), { row: true, label: false });
  assertEquals(preDraftCodeRow('share_disabled', true), { row: true, label: false });
  assertEquals(preDraftCodeRow('none', false), { row: false, label: false });
  // A code that could not be read: the label stays, or "Try again" names nothing.
  assertEquals(preDraftCodeRow('try_again', true), { row: true, label: true });
  assertEquals(preDraftCodeRow('try_again', false), { row: false, label: false });
  assert(card.includes('accessibilityLabel={`${INVITE_CODE_LABEL} ${inviteCode}`}'), 'VoiceOver still says "Invite code"');
});

Deno.test('your own name under your crest is the text shade of your colour', () => {
  assert(card.includes('color={isYou ? colors.youText : colors.text2}'));
});

// ── The commissioner's card ────────────────────────────────────────────────

Deno.test('the blockers card has one headline on Home: the deadline, or "The draft is postponed"', () => {
  // Home draws `copy.tag ?? copy.title` (the lobby draws both: lean-untouched.test.ts).
  const headline = (phase: 'risk' | 'postponed', at: string | null) => {
    const c = blockersCardCopy(phase, at);
    return c.tag ?? c.title;
  };
  assertEquals(headline('risk', '4:40 PM GMT'), 'Needs you before 4:40 PM GMT');
  assertEquals(headline('risk', null), 'Needs you before the draft room opens');
  assertEquals(headline('postponed', '4:40 PM GMT'), 'The draft is postponed');
});

Deno.test('Home\'s blockers card is one card, not a card in a card, its blockers 20pt apart', () => {
  const blockers = SOURCES['components/game/DraftBlockersCard.tsx'];
  assert(blockers.includes('<View key={`${b.code}-${i}`} style={styles.leanBlocker}>'), 'no inner card on Home');
  assert(/leanBlockers: \{\s*gap: space\[6\],/.test(blockers), '20pt between two blockers');
});

Deno.test('the lines under the countdown and the crests are capped: at AX5 an uncapped callout outgrew the card it sits in', () => {
  const card = SOURCES['components/home/PreDraftCard.tsx'];
  assert(card.includes('<Text variant="callout" subOf="headline" style={styles.bold}>{keepTime(draftDateLine(dateLabel!))}</Text>'));
  assert(card.includes('<Text variant="callout" subOf="headline" style={styles.bold} accessibilityLabel={membersPlan.spokenLine ?? undefined}>{membersPlan.line}</Text>'));
});
