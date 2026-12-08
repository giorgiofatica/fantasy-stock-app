/** EXPO_PUBLIC_HOURS_FIXTURE (DEV captures only; a release build reads nothing). See hoursFixture.ts. */
import { hoursFixtureCalendar, hoursFixtureRow, parseHoursFixture } from './hoursFixture';

const raw = __DEV__ ? process.env.EXPO_PUBLIC_HOURS_FIXTURE : undefined;
const fixture = parseHoursFixture(raw);
const launchedAt = Date.now();

export const HOURS_KNOB = fixture
  ? {
      calendar: fixture.calendarFails ? null : hoursFixtureCalendar(fixture),
      read: () => Promise.resolve(hoursFixtureRow(fixture, Date.now() - launchedAt)),
    }
  : null;
