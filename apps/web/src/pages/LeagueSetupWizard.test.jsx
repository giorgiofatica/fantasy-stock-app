// New leagues must be Matchup: the server refuses Duration
// (supabase/migrations/20261203000000_refuse_new_duration_leagues.sql) and
// PRODUCT_RULES keeps the League type card with Matchup alone.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import LeagueSetupWizard from './LeagueSetupWizard';

const goToType = () => {
  fireEvent.change(screen.getByPlaceholderText('Enter league name'), { target: { value: 'Test League' } });
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Continue'));
  fireEvent.click(screen.getByText('Continue'));
};

describe('LeagueSetupWizard league type', () => {
  it('offers Matchup alone, already selected, and not Duration', () => {
    render(<LeagueSetupWizard onComplete={() => {}} />);
    goToType();
    expect(screen.getByText('Step 4: League Type')).toBeTruthy();
    expect(screen.queryByText('Duration-based')).toBeNull();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(1);
    expect(radios[0].value).toBe('matchup');
    expect(radios[0].checked).toBe(true);
  });

  it('submits league_type matchup by default, with weeks and playoffs and no duration', () => {
    const onComplete = vi.fn();
    render(<LeagueSetupWizard onComplete={onComplete} />);
    goToType();
    fireEvent.click(screen.getByText('Continue')); // 4 -> 5 weeks
    fireEvent.click(screen.getByText('Continue')); // 5 -> 6 playoffs
    fireEvent.click(screen.getByText('Continue')); // 6 -> 7 draft mode
    fireEvent.click(screen.getByLabelText('No Budget'));
    fireEvent.click(screen.getByText('Start Draft'));
    expect(onComplete).toHaveBeenCalledTimes(1);
    const p = onComplete.mock.calls[0][0];
    expect(p.leagueType).toBe('matchup');
    expect(p.duration).toBeNull();
    expect(p.numWeeks).toBeGreaterThanOrEqual(7);
    expect(p.playoffTeams).toBeGreaterThanOrEqual(2);
  });
});
