import { View, useWindowDimensions } from 'react-native';
import { Skeleton } from '@/components/Skeleton';
import { codeSkeletonSize } from '@/lib/game/inviteCodeSkeleton';
import type { TypeVariant } from '@/constants/tokens/type';

// The invite code while the member's own code is being read (lib/game/inviteCodeSkeleton.ts says how it is sized): one
// skeleton block where the code will be, so the code landing moves nothing. Same variant and letter spacing as the
// InviteCodeText it stands in for. Skeleton handles Dark and Reduce Motion.
const LOADING = 'Loading';

export function InviteCodeSkeleton({ variant, letterSpacing = 0, subOf }: { variant: TypeVariant; letterSpacing?: number; subOf?: TypeVariant }) {
  const { fontScale } = useWindowDimensions();
  const { width, height, borderRadius } = codeSkeletonSize(variant, fontScale, letterSpacing, subOf);
  // maxWidth: at the largest sizes one code is wider than a narrow card; the block fits it, as the code itself fits to one line.
  // One accessible element, "Loading" and busy, like every other loading surface (LoadingSkeletons, LeagueStates):
  // VoiceOver reads "Invite code", then that the code is loading, never a silent gap before a dimmed Share.
  return (
    <View accessible accessibilityLabel={LOADING} accessibilityState={{ busy: true }} style={{ maxWidth: '100%' }}>
      <Skeleton width={width} height={height} borderRadius={borderRadius} style={{ maxWidth: '100%' }} />
    </View>
  );
}
