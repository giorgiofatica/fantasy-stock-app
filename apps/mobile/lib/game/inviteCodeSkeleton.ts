/**
 * The loading look of an invite code (Design Lead ruling on #691, UX_RULES §9: every async state has a designed look,
 * skeletons not spinners, never a bare label). While the member's own code is being read, a skeleton block stands where the
 * code will be, sized so the code landing moves nothing:
 *  - height = the code text's line height at the CURRENT font scale (the variant's lineHeight, times the scale up to the
 *    variant's own cap: what Text draws, components/sp/Text.tsx);
 *  - width = about one code's width (ten glyphs plus the caller's letter spacing), never wider than its container;
 *  - radius = `radius.sm`, the small-bar radius the other skeletons use (LoadingSkeletons).
 * Pure, for tests-deno; components/game/InviteCodeSkeleton.tsx draws it.
 */
import { radius } from '../../constants/tokens/radius';
import { type, type TypeVariant } from '../../constants/tokens/type';

/** An invite code is ten symbols (lib/inviteCode.ts). */
export const INVITE_CODE_LENGTH = 10;
/** The average advance of a bold capital or digit in the app's face, in em: the width of "one code" is an estimate, not a measure. */
export const CODE_GLYPH_EM = 0.62;

export const CODE_SKELETON_RADIUS = radius.sm;

/** The scale Text really draws at: Dynamic Type up to the variant's own ceiling (none = uncapped). */
export function drawnScale(variant: TypeVariant, fontScale: number, subOf?: TypeVariant): number {
  // `subOf`: a sub-line's cap is never above its title's (Text's own rule).
  const caps = [type[variant].maxScale, subOf ? type[subOf].maxScale : undefined].filter((c): c is number => c !== undefined);
  return Math.min(fontScale, ...caps);
}

export function codeSkeletonSize(
  variant: TypeVariant,
  fontScale: number,
  letterSpacing = 0,
  subOf?: TypeVariant,
): { width: number; height: number; borderRadius: number } {
  const scale = drawnScale(variant, fontScale, subOf);
  const { fontSize, lineHeight } = type[variant];
  return {
    width: Math.round(INVITE_CODE_LENGTH * (CODE_GLYPH_EM * fontSize * scale + letterSpacing)),
    height: Math.round(lineHeight * scale),
    borderRadius: CODE_SKELETON_RADIUS,
  };
}
