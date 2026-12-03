import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';

import { AuthScaffold } from '@/components/shell/AuthScaffold';
import { HowItWorksSheet } from '@/components/shell/HowItWorksSheet';
import { ProfileView } from '@/components/shell/ProfileView';
import { crestCountLabel } from '@/lib/crests/holdings';
import { useMyCrests } from '@/lib/crests/myCrestsStore';
import { useSession } from '@/lib/SessionProvider';
import { profileBackLabel } from '@/lib/shell/profileBack';

// Phase 3b-1 — Profile (spec row 11). Reached from the avatar on any tab; the back link names that tab (?from=, W8 F3).
export default function ProfileScreen() {
  const { user, username, signOut } = useSession();
  const [howItWorks, setHowItWorks] = useState(false);
  const { mine, loaded, showRecruiter } = useMyCrests();
  const { from } = useLocalSearchParams<{ from?: string | string[] }>();
  return (
    <AuthScaffold back={{ label: profileBackLabel(from), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}>
      <ProfileView
        username={username}
        email={user?.email ?? null}
        onUsername={() => router.push('/username')}
        onChangePassword={() => router.push('/change-password')}
        onAppearance={() => router.push('/appearance')}
        onHowItWorks={() => setHowItWorks(true)}
        onSignOut={signOut}
        wornCrest={mine.worn}
        crestCount={loaded ? crestCountLabel(mine, showRecruiter) : null}
        onCrests={() => router.push('/crests')}
        onDeleteAccount={() => router.push('/delete-account')}
      />
      <HowItWorksSheet visible={howItWorks} onClose={() => setHowItWorks(false)} />
    </AuthScaffold>
  );
}
