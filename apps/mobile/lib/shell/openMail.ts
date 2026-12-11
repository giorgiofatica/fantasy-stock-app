// Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, Part 2 item 1): "Open Mail" on "Check your email".
//
// iOS opens the stock Mail app (its inbox, not a compose window) from the `message://` scheme. There is no scheme for
// "whichever mail app the person uses": Gmail (googlegmail://) and Outlook (ms-outlook://) each have their own and are out of
// scope. A person with Mail removed has none that works, so the button is SHOWN only when canOpenURL('message://') is true
// (Giorgio, 2026-12-10, "A" on the board's #call-open-mail; never a button that does nothing). It is true whenever Mail is installed,
// even with no account set up; Mail then opens its own setup screen, which is acceptable. Asking needs 'message' in
// ios.infoPlist.LSApplicationQueriesSchemes (app.json); without it canOpenURL answers false and the button never shows, which
// is the safe direction. If the open itself still fails, nothing visible happens and there is no error line (no new words, no
// retry loop). The email's own link, not this button, is what finishes the sign-up.
//
// Pure: the opener is injected (expo-linking's `openURL` in the screen), so tests-deno drives every outcome.

import { CONFIRM_EMAIL_COPY as COPY } from '../../constants/confirmEmailCopy';

export const MAIL_URL = 'message://';

/** Opens the Mail app. Resolves true if the phone accepted the open, false if it could not (never rejects, never throws). */
export async function openMail(open: (url: string) => Promise<unknown>): Promise<boolean> {
  try {
    await open(MAIL_URL);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether "Open Mail" is drawn. True only when the phone says it can open `message://`; a rejection, a throw, or an answer
 * that is not exactly `true` all read as "no", so the screen is then exactly what it was before the button existed.
 */
export async function canShowOpenMail(canOpen: (url: string) => Promise<unknown>): Promise<boolean> {
  try {
    return (await canOpen(MAIL_URL)) === true;
  } catch {
    return false;
  }
}

export type CheckEmailAction = { kind: 'openMail' | 'back' | 'resend'; label: string };

/**
 * The card's two buttons on "Check your email", first then second. With Mail: "Open Mail", then "Send again"; the card's own
 * "Back to sign in" goes because the scaffold's top-left row does that job. Without Mail: the pair it had before the button.
 */
export function checkEmailActions(openMailShown: boolean): [CheckEmailAction, CheckEmailAction] {
  return [
    openMailShown ? { kind: 'openMail', label: COPY.openMail } : { kind: 'back', label: COPY.back },
    { kind: 'resend', label: COPY.resend },
  ];
}
