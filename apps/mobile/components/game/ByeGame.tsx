import { Scoreboard } from '@/components/sp/gn/Scoreboard';
import { COPY } from '@/lib/game/gameCopy';
import { BYE_HALF } from '@/lib/game/matchupRosterView';

/** All matchups' bye (and the recap's): the same card as every other game, "Bye week" in the other half (Giorgio, 2026-12-12).
 * No total and no line under it; VoiceOver keeps "Bye week · no result". */
export function ByeGame({ name, mine, crestId }: { name: string; mine: boolean; crestId?: string | null }) {
  return (
    <Scoreboard
      size="compact"
      mine={mine}
      you={{ name, crestId, gain: 0 }}
      opponent={null}
      bye={{ label: BYE_HALF, line: COPY.byeNoResult }}
      blank="empty"
      spoken={COPY.byeNoResult}
    />
  );
}
