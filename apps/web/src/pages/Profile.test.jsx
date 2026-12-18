import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Avatars are crests now and the server refuses a changed avatar
// (STATUS item 49). The web Profile page must never offer or send one.
const upsert = vi.fn();

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../auth/useAuthUser', () => ({
  useAuthUser: () => ({ id: 'u1', email: 'a@b.test', last_sign_in_at: null }),
}));
vi.mock('../supabase/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { username: 'old', avatar: '📊' }, error: null }),
        }),
      }),
      upsert: (...args) => {
        upsert(...args);
        return Promise.resolve({ error: null });
      },
    }),
    auth: { signOut: vi.fn(), updateUser: vi.fn() },
  },
}));

import Profile from './Profile';

describe('Profile avatar removal', () => {
  beforeEach(() => upsert.mockClear());

  it('has no avatar picker control', async () => {
    render(<Profile />);
    await screen.findByLabelText('Username');
    expect(screen.queryByTitle('Change avatar')).toBeNull();
    expect(screen.queryByText('Change')).toBeNull();
    expect(screen.queryByText('Choose Avatar')).toBeNull();
  });

  it('saving the profile never sends an avatar', async () => {
    render(<Profile />);
    const input = await screen.findByLabelText('Username');
    await waitFor(() => expect(input).toHaveValue('old'));
    fireEvent.change(input, { target: { value: 'newname' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(upsert).toHaveBeenCalled());
    for (const [payload] of upsert.mock.calls) {
      expect(payload).not.toHaveProperty('avatar');
    }
  });
});
