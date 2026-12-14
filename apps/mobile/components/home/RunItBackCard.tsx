import { useState } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { Button } from '@/components/sp/Button';
import { supabase } from '@/lib/supabase';
import { seamRpc } from '@/lib/game/seamCalls';
import { useLeagueContext } from '@/lib/LeagueContext';

/** R1 (Home, season complete, the commissioner only): "Run it back" under the champion
 * card, the button alone (Giorgio, 2026-12-12); VoiceOver still says which season.
 * Members see the champion card without it. Runs renew_league and moves to the new
 * league's roster. */
export function RunItBackCard() {
  const { setActiveLeagueId, activeLeagueId, refresh } = useLeagueContext();
  const [busy, setBusy] = useState(false);
  const runItBack = async () => {
    if (!activeLeagueId || busy) return;
    setBusy(true);
    const { data, error } = await seamRpc('renew_league', { p_league_id: activeLeagueId });
    setBusy(false);
    const res = data as { status?: string; league_id?: string } | null;
    if (error || !res || (res.status !== 'renewed' && res.status !== 'already_renewed') || !res.league_id) {
      Alert.alert('Not started', 'The renewal did not start. Try again.');
      return;
    }
    setActiveLeagueId(res.league_id);
    await refresh();
    router.push('/(tabs)/league');
  };
  return <Button label="Run it back" accessibilityLabel="Season 2. Run it back" onPress={() => void runItBack()} disabled={busy} />;
}
