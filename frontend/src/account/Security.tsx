import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../api';
import { switchSession } from './session';
import { Button, Card } from '../ui';
export default function Security() {
  const nav = useNavigate(),
    client = useQueryClient();
  const update = useMutation({
    mutationFn: (form: HTMLFormElement) =>
      api('/auth/password', {
        method: 'POST',
        data: Object.fromEntries(new FormData(form)),
      }),
    onSuccess: async () => {
      await switchSession(client, null);
      nav('/login', { replace: true, state: { changed: true } });
    },
  });
  return (
    <section className="zc-panel-body">
      <h1>Account security</h1>
      <p className="zc-lead">
        Changing your password signs you out on every device. Sign out also ends
        all sessions.
      </p>
      <Card>
        <form
          className="zc-form"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate(e.currentTarget);
          }}
        >
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              name="current"
              required
            />
          </label>
          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              name="replacement"
              minLength={12}
              required
              aria-describedby="password-rule"
            />
          </label>
          <p id="password-rule">
            Choose a different password with at least 12 characters and no more
            than 72 bytes.
          </p>
          {update.isError && (
            <p role="alert" className="zc-issue">
              {errorText(update.error)}
            </p>
          )}
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? 'Updating…' : 'Change password and sign out'}
          </Button>
        </form>
      </Card>
    </section>
  );
}
