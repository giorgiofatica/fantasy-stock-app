/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRevealSuppression } from '@/lib/crests/useRevealSuppression';
import { LinearGradient } from 'expo-linear-gradient';
import { Modal, NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { RIM_WIDTH } from '@/constants/tokens/elevation';
import { Card } from '@/components/sp/Card';
import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { isLargeText } from '@/components/sp/logic/largeText';
import { fontScaleKey } from '@/components/sp/logic/remeasureKey';
import { InfoPicture } from '@/components/game/InfoVisuals';
import { WalkthroughPictureView } from '@/components/game/WalkthroughVisuals';
import { INFO_FIXTURE } from '@/lib/shell/captureDev';
import { clearOf } from '@/components/shell/topBarFade';
import {
  CLOSE_LABEL,
  INFO_POPUPS,
  aboutLabel,
  FLASH_DELAY_MS,
  arrivalCue,
  offsetForPage,
  pageAtOffset,
  pageLabel,
  pageRoom,
  pagesToRewind,
  popupFit,
  scrollFades,
  squareFrame,
  squareIsSnug,
  squareIsTight,
  titleScrollsWithPage,
  topFadeOpacity,
  turnPage,
  type InfoKey,
} from '@/lib/game/infoPopups';
import {
  WALKTHROUGH_TITLE,
  pictureInfo,
  walkthroughPages,
  type HiddenPicture,
  type WalkthroughPicture as WalkthroughPictureKind,
  type WalkthroughScreen,
  type WalkthroughVersion,
} from '@/lib/game/walkthroughs';
import { heldLineProps, type HeldLine } from '@/lib/game/weekLine';
import { keepDayTime, keepLastPair, keepTime } from '@/lib/game/keepDots';

// The "i" and the popups (UX rule 13; PRODUCT_RULES "An 'i' popup beside a choice is one page", "A short walkthrough the first
// time you open a screen"). Spec: the Design Lead's boards, docs/design/screens/info-fill-1210.jsx and walkthrough-fill.
//
//  - InfoButton: a 44 pt target at the end of a row, a grey glyph. It opens the popup and NEVER selects the row (it is a
//    sibling of the row's own control, never inside it).
//  - ONE CARD for every popup, over a dimmed screen: a square (Giorgio, 2026-12-10: "one consistent square pop up and not shift
//    ssizes"), the screen's width less 16 pt each side, both ways, sized from the screen alone, centred, the same on every page
//    and at every text size (squareFrame). The x closes it, and so does a tap on the dimmed screen.
//  - An option's "i" popup is ONE page (Giorgio, 2026-12-10, "A"): the option's name, his line, then its picture filling the
//    rest. No dots and nothing to swipe.
//  - A first-visit WALKTHROUGH (lib/game/walkthroughs.ts) is two to four pages, each one or two lines and one picture. No
//    button: a swipe turns the page, and the dots under the pages are the page control (a 44 pt row; tap a dot to turn;
//    VoiceOver "Page 1 of N", swipe up or down to turn). It always opens on page 1.
//  - A page that does not fit scrolls inside the card, fading under the title and at the bottom (scrollFades), never sliced by
//    a hard line.
//  - The TITLE is held above the pages at the default text size, where no page scrolls, with no fill of its own so the card's
//    rim runs unbroken. Above that size it is the top of each page and scrolls away with it, leaving only the x floating
//    (titleScrollsWithPage). It stops at 1.6x (the `title` variant's own cap), the picture's labels at 1.4x, and the lines grow
//    the whole way: they are the part you read.

/** The "i": a 44 pt target. `edge` tucks it 10 pt into the card's padding, so the glyph (not the box) sits at the content edge. */
export function InfoButton({ info, onOpen, edge = false }: { info: InfoKey; onOpen: (info: InfoKey) => void; edge?: boolean }) {
  return (
    <Pressable
      onPress={() => onOpen(info)}
      accessibilityRole="button"
      accessibilityLabel={aboutLabel(INFO_POPUPS[info].title)}
      style={[styles.infoHit, edge && styles.infoEdge]}
      testID={`info-${info}`}
    >
      <Icon name="info" size="headline" tone="text2" />
    </Pressable>
  );
}

/** What a popup shows: an option's one page, or a screen's walkthrough for a version. */
export type PopupSpec = { kind: 'info'; info: InfoKey } | { kind: 'walkthrough'; screen: WalkthroughScreen; version: WalkthroughVersion };

interface Shown {
  spec: PopupSpec;
  id: number;
}

/** The popup's owner: `open(key)` from an "i", `openWalkthrough(screen, version)` for a screen's walkthrough, and `popup` to
 * render once on the screen. Opening always starts on page 1. `week`: Matchup's page 1 line with the times of the week on
 * screen, read at each render, never frozen at the open. */
export function useInfoPopup(week?: HeldLine): {
  open: (info: InfoKey) => void;
  openWalkthrough: (screen: WalkthroughScreen, version: WalkthroughVersion) => void;
  popup: React.JSX.Element;
  visible: boolean;
} {
  // `id` is a new mount each time it opens, so the pager and its page state start over (page 1); `shown` outlives `visible` so
  // the card does not empty itself while the Modal fades out.
  const [shown, setShown] = useState<Shown | null>(null);
  const [visible, setVisible] = useState(false);
  const show = useCallback((spec: PopupSpec) => {
    setShown((s) => ({ spec, id: (s?.id ?? 0) + 1 }));
    setVisible(true);
  }, []);
  const open = useCallback((info: InfoKey) => show({ kind: 'info', info }), [show]);
  const openWalkthrough = useCallback((screen: WalkthroughScreen, version: WalkthroughVersion) => show({ kind: 'walkthrough', screen, version }), [show]);
  const close = useCallback(() => setVisible(false), []);
  // DEV captures only: open the fixture's popup once, through the real open() (never a store forced on).
  useEffect(() => {
    if (INFO_FIXTURE) open(INFO_FIXTURE.info);
  }, [open]);
  const popup = <InfoPopup visible={visible} shown={shown} onClose={close} week={week} />;
  return { open, openWalkthrough, popup, visible };
}

interface InfoPopupProps {
  visible: boolean;
  shown: Shown | null;
  onClose: () => void;
  week?: HeldLine;
}

export function InfoPopup({ visible, shown, onClose, week }: InfoPopupProps) {
  const { colors } = useTheme();
  // A crest reveal never plays over an open popup (lib/crests/revealPlacement.ts).
  useRevealSuppression(visible);
  const { fontScale } = useWindowDimensions();
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root} accessibilityViewIsModal>
        {/* The dimmed screen: a tap closes. Not a VoiceOver stop (the x is the control that closes). */}
        <Pressable style={[styles.scrim, { backgroundColor: colors.scrim }]} onPress={onClose} accessible={false} testID="info-scrim" />
        {shown ? <PopupCard key={`${shown.id}-${fontScaleKey(fontScale)}`} spec={shown.spec} onClose={onClose} week={week} /> : null}
      </View>
    </Modal>
  );
}

const GUTTER = 16;
const PAGE_PADDING = space[6];
/** The dots' row, on the card's bottom edge. */
const DOTS_ROW = 44;
/** A popup of one page has no dots: its picture stops this far above the card's bottom edge. */
const BOTTOM_EDGE = space[6];
/** How tall a scrolled page's soft edge is. */
const FADE = space[7];
/** The x's row: its top inset and its 44 pt target. Where the title scrolls, the top fade is this tall (DL re-gate, 2026-12-10). */
const CLOSE_ROW = space[3] + 44;

function PopupCard({ spec, onClose, week }: { spec: PopupSpec; onClose: () => void; week?: HeldLine }) {
  const { colors } = useTheme();
  const { width, height, fontScale } = useWindowDimensions();
  const large = isLargeText(fontScale);
  // Every popup opens on page 1.
  const [page, setPage] = useState(1);
  // Each page's measured content height: the pager is as tall as the page it shows, so the card hugs it (popupFit).
  const [heights, setHeights] = useState<number[]>([]);
  // The pinned header's measured height: the pager gets what the card's maximum height leaves after it and the dots (pageRoom).
  const [headerHeight, setHeaderHeight] = useState(0);
  const pager = useRef<ScrollView>(null);
  // Each page's own vertical scroll view: to put a page back at its top, and to flash its scroll indicator.
  const bodies = useRef<(ScrollView | null)[]>([]);
  const titleScrolls = titleScrollsWithPage(fontScale);
  const square = squareFrame({ screenWidth: width, screenHeight: height, gutter: GUTTER });
  const tight = squareIsTight(square.width);
  const snug = squareIsSnug(square.width);
  const pageWidth = square.width;
  // Each page's scroll offset, for the card's soft edges.
  const [offsets, setOffsets] = useState<number[]>([]);
  const setOffset = (i: number, y: number) =>
    setOffsets((prev) => {
      if ((prev[i] ?? 0) === y) return prev;
      const next = [...prev];
      next[i] = y;
      return next;
    });

  const title = spec.kind === 'info' ? INFO_POPUPS[spec.info].title : WALKTHROUGH_TITLE[spec.screen];
  const heading = (
    <Text variant="title" accessibilityRole="header" style={styles.title}>
      {title}
    </Text>
  );
  const pages: React.JSX.Element[] =
    spec.kind === 'info'
      ? [
          <View key="one" style={[styles.pageStack, tight && styles.pageStackTight]}>
            {/* The line grows the whole way (no cap): it is the part you read. */}
            <Text variant="body" selectable={false}>{large ? INFO_POPUPS[spec.info].line : keepLastPair(INFO_POPUPS[spec.info].line)}</Text>
            {/* One spoken description for the whole picture (approved as written: infoPopups.ts, VO_*). */}
            <View style={[styles.panel, tight && styles.panelTight, { backgroundColor: colors.inset }]} accessible accessibilityLabel={INFO_POPUPS[spec.info].voice}>
              <InfoPicture info={spec.info} snug={snug} />
            </View>
          </View>,
        ]
      : walkthroughPages(spec.screen, spec.version, week?.text).map((w, i) => {
          // Still reading the week's times: the line keeps its height, unseen and unspoken.
          const held = !!(week?.held && w.picture === 'week');
          return (
            <View key={i} style={[styles.pageStack, tight && styles.pageStackTight]}>
              {w.lines.map((line) => (
                <Text key={line} variant="body" selectable={false} {...heldLineProps(held)} lineBreakStrategyIOS={w.picture === 'week' ? 'push-out' : undefined}>{large ? keepTime(line) : keepDayTime(keepTime(line))}</Text>
              ))}
              {/* The week's picture reads the same window as the line, so it too waits, unseen, until the times are read. */}
              <View style={[styles.grow, held && styles.heldPicture]}>
                <WalkthroughPicture picture={w.picture} weekWindow={week?.window ?? null} tight={tight} snug={snug} />
              </View>
            </View>
          );
        });
  const total = pages.length;
  // A single page has nothing to turn: no dots, no swipe.
  const paged = total > 1;
  const dotsRow = paged ? DOTS_ROW : BOTTOM_EDGE;

  // A page always begins at its TOP (DL verdict on #667): put every page that is not showing back, while it is off screen, as a turn begins.
  const rewindOthers = () => {
    for (const n of pagesToRewind(page, total)) bodies.current[n - 1]?.scrollTo({ y: 0, animated: false });
    for (const n of pagesToRewind(page, total)) setOffset(n - 1, 0);
  };
  const goTo = (next: number) => {
    // The page coming in starts at its top, not where its last visit left it.
    bodies.current[next - 1]?.scrollTo({ y: 0, animated: false });
    setPage(next);
    setOffset(next - 1, 0);
    pager.current?.scrollTo({ x: offsetForPage(next, pageWidth, total), animated: true });
  };
  const onSettle = (e: NativeSyntheticEvent<NativeScrollEvent>) => setPage(pageAtOffset(e.nativeEvent.contentOffset.x, pageWidth, total));

  const room = pageRoom({ maxCard: square.height, headerHeight, dotsRow });
  const fit = popupFit({ pageHeight: heights[page - 1], available: room });
  // The native cue that a page scrolls: flash its indicator when it opens and on each page change, only when it is longer than the
  // card (arrivalCue). On open the height is not known yet, so the flash comes when the first layout reports it.
  const cue = arrivalCue({ pageHeight: heights[page - 1], available: room });
  useEffect(() => {
    if (!cue.flash) return undefined;
    // After the card has faded in / the page has slid in and the scroll view has its final frame: a flash sent in the same commit that
    // gives the page its bound finds nothing to scroll yet (native UIScrollView) and shows nothing.
    const t = setTimeout(() => bodies.current[page - 1]?.flashScrollIndicators(), FLASH_DELAY_MS);
    return () => clearTimeout(t);
  }, [page, cue.flash]);

  return (
    <Card
      style={[styles.card, { borderRadius: radius.xl, top: square.top, left: square.left, width: square.width, height: square.height }]}
      testID="info-popup"
    >
      {/* The pinned header: the title, outside every page. It has NO fill of its own (DL re-gate on #667): the card is already the
          surface, the pager clips below the header, and an opaque fill here painted over the card's hairline rim along the title
          row. When the title is part of each page (titleScrolls) all that stays above them is the rim's own row: the card draws its
          rim UNDER its children, so a page or its fade starting at the very top would paint over it. */}
      {titleScrolls ? (
        <View style={styles.rimRow} onLayout={(e) => setHeaderHeight(Math.ceil(e.nativeEvent.layout.height))} />
      ) : (
        <View
          style={styles.header}
          onLayout={(e) => setHeaderHeight(Math.ceil(e.nativeEvent.layout.height))}
          testID="info-header"
        >
          {heading}
        </View>
      )}
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        scrollEnabled={paged}
        directionalLockEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={rewindOthers}
        onMomentumScrollEnd={onSettle}
        scrollEventThrottle={16}
        style={[styles.pager, { height: room }]}
        testID="info-pager"
      >
        {pages.map((content, i) => (
          <View
            key={i}
            // The page not showing is not a VoiceOver stop: a screen reader stays on the page that is open.
            accessibilityElementsHidden={page !== i + 1}
            importantForAccessibility={page === i + 1 ? 'auto' : 'no-hide-descendants'}
            // The page is as tall as the pager, so its own ScrollView has a bound to scroll against.
            style={{ width: pageWidth, height: room }}
          >
            {/* The page fills the card when it is short, and scrolls inside it when it is longer than the room (popupFit). */}
            <ScrollView
              ref={(r) => {
                bodies.current[i] = r;
              }}
              directionalLockEnabled
              scrollEnabled={page === i + 1 ? fit.scrolls : false}
              onScroll={(e) => setOffset(i, Math.round(e.nativeEvent.contentOffset.y))}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={page === i + 1 && fit.scrolls}
              contentContainerStyle={styles.grow}
            >
              <View
                style={styles.pageContent}
                onLayout={(e) => {
                  const h = Math.ceil(e.nativeEvent.layout.height);
                  setHeights((prev) => {
                    if (prev[i] === h) return prev;
                    const next = [...prev];
                    next[i] = h;
                    return next;
                  });
                }}
              >
                {titleScrolls ? <View style={styles.titleInPage}>{heading}</View> : null}
                {content}
              </View>
            </ScrollView>
            <SoftEdges edges={scrollFades({ offset: offsets[i], pageHeight: heights[i], room })} color={colors.surface} underClose={titleScrolls ? topFadeOpacity(offsets[i]) : null} />
          </View>
        ))}
      </ScrollView>
      {paged ? <PageDots page={page} total={total} onTurn={goTo} dotColor={colors.text} offColor={colors.borderStrong} /> : <View style={styles.bottomEdge} />}
      {/* The x floats in the corner, pinned, above whichever page is showing. */}
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={CLOSE_LABEL} style={styles.close} testID="info-close">
        <View style={[styles.closeDisc, { backgroundColor: colors.inset }]}>
          <Icon name="close" size="callout" tone="text" />
        </View>
      </Pressable>
    </Card>
  );
}

/** The card's soft edges over a scrolled page: the card's own surface into itself at alpha 0, held inside the rim.
 * `underClose` (the title scrolls, so words pass under the floating x): the top edge is as tall as the x's row and solid behind
 * the x, so nothing is drawn crisp under it; its value is how far it has come in. `null`: the ordinary short edge. */
function SoftEdges({ edges, color, underClose }: { edges: { top: boolean; bottom: boolean }; color: string; underClose: number | null }) {
  return (
    <>
      {edges.top && underClose === null ? <LinearGradient colors={[color, clearOf(color)]} style={[styles.fade, styles.fadeTop]} pointerEvents="none" testID="info-fade-top" /> : null}
      {edges.top && underClose !== null ? (
        <LinearGradient
          colors={[color, color, clearOf(color)]}
          locations={[0, 0.5, 1]}
          style={[styles.fade, styles.fadeTop, styles.fadeUnderClose, { opacity: underClose }]}
          pointerEvents="none"
          testID="info-fade-under-close"
        />
      ) : null}
      {edges.bottom ? <LinearGradient colors={[clearOf(color), color]} style={[styles.fade, styles.fadeBottom]} pointerEvents="none" testID="info-fade-bottom" /> : null}
    </>
  );
}

/**
 * A walkthrough page's picture. A format picture is Create league's own, with its approved spoken description (PICTURE_INFO); every
 * other picture is drawn for the eye and hidden from VoiceOver, because the page's line already says what it shows. No new words.
 */
function WalkthroughPicture({ picture, weekWindow, tight, snug }: { picture: WalkthroughPictureKind; weekWindow?: HeldLine['window']; tight: boolean; snug: boolean }) {
  const { colors } = useTheme();
  const info = pictureInfo(picture);
  const panel = [styles.panel, tight && styles.panelTight, { backgroundColor: colors.inset }];
  if (info) {
    return (
      <View style={panel} accessible accessibilityLabel={INFO_POPUPS[info].voice}>
        <InfoPicture info={info} walkthrough snug={snug} />
      </View>
    );
  }
  return (
    <View style={panel} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WalkthroughPictureView picture={picture as HiddenPicture} weekWindow={weekWindow ?? null} />
    </View>
  );
}

/** The dots: the page indicator and the page control. A 44 pt row (each dot a 44 pt tap target); VoiceOver reads the row as one
 * adjustable element, "Page 1 of N", and a swipe up or down turns the page. */
function PageDots({ page, total, onTurn, dotColor, offColor }: { page: number; total: number; onTurn: (page: number) => void; dotColor: string; offColor: string }) {
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={pageLabel(page, total)}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') onTurn(turnPage(page, 1, total));
        if (e.nativeEvent.actionName === 'decrement') onTurn(turnPage(page, -1, total));
      }}
      style={styles.dots}
      testID="info-dots"
    >
      {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
        <Pressable key={n} onPress={() => onTurn(n)} style={styles.dotHit} testID={`info-dot-${n}`}>
          <View style={[styles.dot, { backgroundColor: n === page ? dotColor : offColor }]} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  infoHit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  // At a card's right edge: the glyph, not the 44 pt box, sits on the content edge.
  infoEdge: {
    marginRight: -10,
  },
  root: {
    flex: 1,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    position: 'absolute',
  },
  pager: {
    flexGrow: 0,
  },
  // The title row. Its gap to the first line is its own BOTTOM padding, so a scrolled page clips that far below the title
  // instead of against it (DL re-gate on #667, AX5). Its centre sits level with the x.
  header: {
    paddingTop: space[5],
    paddingHorizontal: PAGE_PADDING,
    paddingBottom: space[3],
  },
  fade: {
    position: 'absolute',
    left: RIM_WIDTH,
    right: RIM_WIDTH,
    height: FADE,
  },
  fadeTop: {
    top: 0,
    borderTopLeftRadius: radius.xl - RIM_WIDTH,
    borderTopRightRadius: radius.xl - RIM_WIDTH,
  },
  fadeUnderClose: {
    height: CLOSE_ROW - RIM_WIDTH,
  },
  fadeBottom: {
    bottom: 0,
  },
  rimRow: {
    height: RIM_WIDTH,
  },
  // The title at the top of a page: the space the pinned header gave it (the page already has the sides).
  titleInPage: {
    paddingTop: space[5],
    paddingBottom: space[3],
  },
  // Leaves room for the x, which floats over the card's top-right corner.
  title: {
    paddingRight: 36,
  },
  heldPicture: { opacity: 0 },
  grow: {
    flexGrow: 1,
  },
  // Giorgio, 2026-12-10 ("there shouldnt be weird white space"): the words, then the picture's panel takes all the height left,
  // down to the dots or the bottom edge. At a large text size nothing is left over, so the panel keeps its own height and scrolls.
  pageContent: {
    flexGrow: 1,
    paddingHorizontal: PAGE_PADDING,
  },
  pageStack: {
    flexGrow: 1,
    gap: space[3],
  },
  panel: {
    flexGrow: 1,
    justifyContent: 'center',
    borderRadius: radius.xl,
    padding: space[4],
    gap: 10,
    marginTop: space[2],
  },
  // A narrow phone's card (squareIsTight).
  pageStackTight: {
    gap: space[2],
  },
  panelTight: {
    padding: space[3],
    marginTop: 0,
  },
  close: {
    position: 'absolute',
    top: space[3],
    right: space[4],
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  closeDisc: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: DOTS_ROW,
  },
  bottomEdge: {
    height: BOTTOM_EDGE,
  },
  dotHit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
