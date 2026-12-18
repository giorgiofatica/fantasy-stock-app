// The LIVE create form (/leagues renders Leagues.jsx; LeagueSetupWizard is not
// mounted anywhere). New leagues must be Matchup: the server refuses Duration
// (supabase/migrations/20261203000000_refuse_new_duration_leagues.sql).
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const createLeague = vi.fn(async () => ({ id: 'L1' }));
vi.mock('../hooks/useLeagues', () => ({
  default: () => ({
    myLeagues: [], managedLeagues: [], pendingInvites: [], loading: false, error: null,
    createLeague, updateLeague: vi.fn(), saveLeagueSlots: vi.fn(), inviteToLeague: vi.fn(),
    leaveLeague: vi.fn(), deleteLeague: vi.fn(),
  }),
}));
vi.mock('../components/Toast', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));
vi.mock('../components/SlotBuilder', () => ({ default: () => null }));
vi.mock('../supabase/supabaseClient', () => ({ supabase: {} }));
vi.mock('../utils/categoryData', async (orig) => ({ ...(await orig()), fetchCategories: async () => [] }));

import Leagues from './Leagues';

const openCreate = () => {
  render(<MemoryRouter><Leagues /></MemoryRouter>);
  fireEvent.click(screen.getByText('Create New'));
};

describe('Leagues create form: league type', () => {
  beforeEach(() => createLeague.mockClear());

  it('offers no Duration choice and no league type picker', () => {
    openCreate();
    expect(screen.queryByText('League Type')).toBeNull();
    expect(screen.queryByText(/Duration-based/)).toBeNull();
    expect(screen.queryByText('League Duration')).toBeNull();
    expect(screen.getByText('Season Weeks')).toBeTruthy();
    expect(screen.getByText('Playoff Teams')).toBeTruthy();
  });

  it('creates a matchup league with weeks and playoffs', async () => {
    openCreate();
    fireEvent.change(screen.getByPlaceholderText('Enter league name'), { target: { value: 'Test League' } });
    const draft = document.querySelector('input[type="datetime-local"]');
    fireEvent.change(draft, { target: { value: '2027-01-04T09:00' } });
    fireEvent.click(screen.getByText('Create League'));
    await waitFor(() => expect(createLeague).toHaveBeenCalledTimes(1));
    const args = createLeague.mock.calls[0][0];
    expect(args.leagueType).toBe('matchup');
    expect(args.numWeeks).toBeGreaterThan(0);
    expect(args.playoffTeams).toBeGreaterThan(0);
  });
});
