import { useEffect, useState } from 'react';
import * as Linking from 'expo-linking';

import { CAPTURE } from '@/lib/shell/captureDev';
import { canShowOpenMail } from '@/lib/shell/openMail';

/**
 * Whether this phone can open Mail. Asked by the screens that can show "Check your email" WHILE THEIR FORM IS UP, so the
 * answer is in before that card exists (a sign-up request sits between the two) and its buttons never swap under a thumb.
 * False until the phone says yes.
 */
export function useCanOpenMail(): boolean {
  const [canOpen, setCanOpen] = useState(false);

  useEffect(() => {
    let live = true;
    // DEV captures only (lib/shell/captureKnobs.ts): the iOS Simulator has no Mail app, so the knob answers for the phone.
    const ask = CAPTURE.checkEmail
      ? () => Promise.resolve(CAPTURE.checkEmail === 'mail')
      : (u: string) => Linking.canOpenURL(u);
    void canShowOpenMail(ask).then((ok) => {
      if (live) setCanOpen(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  return canOpen;
}
