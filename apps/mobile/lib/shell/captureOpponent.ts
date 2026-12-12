// DEV capture only (EXPO_PUBLIC_CAPTURE_OPP_NAME, never read in a release bundle): the fixture opponent's display name, so the number-fit
// gate can shoot the longest real name ("FearlessMongoose999") on the Matchup scoreboard. Read in ONE place, under __DEV__.
export const CAPTURE_OPPONENT_NAME: string | undefined = __DEV__ ? process.env.EXPO_PUBLIC_CAPTURE_OPP_NAME || undefined : undefined;
