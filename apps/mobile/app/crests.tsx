import { router } from 'expo-router';

import { CrestsScreen } from '@/components/crests/CrestsScreen';
import { AuthScaffold } from '@/components/shell/AuthScaffold';
import { ScreenTitle } from '@/components/shell/ScreenTitle';
import { useMyCrests } from '@/lib/crests/myCrestsStore';

// Crests (his pick, 2026-12-03): the collection on its own screen. Reached from the "Crests" row on Profile (app/profile.tsx),
// which is reached from the avatar on every tab, so it is mounted in every state a signed-in manager is in.
export default function CrestsRoute() {
  const { mine, showRecruiter, wear } = useMyCrests();
  return (
    <AuthScaffold back={{ label: 'Profile', onPress: () => (router.canGoBack() ? router.back() : router.replace('/profile')) }}>
      <ScreenTitle>Crests</ScreenTitle>
      <CrestsScreen mine={mine} showRecruiter={showRecruiter} onWear={wear} />
    </AuthScaffold>
  );
}
