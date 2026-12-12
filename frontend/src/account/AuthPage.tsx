import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { api, errorText } from '../api';
import { landingFor, readUser, switchSession } from './session';
import { Button } from '../ui';

const basic = z.object({
  displayName: z.string().trim().max(80).optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email('Enter a valid email address.')),
  password: z
    .string()
    .min(1, 'Enter your password.')
    .refine(
      (v) => new TextEncoder().encode(v).length <= 72,
      'Use a password of at most 72 bytes.',
    ),
});
const registration = basic.superRefine((v, ctx) => {
  if (!v.displayName)
    ctx.addIssue({
      code: 'custom',
      path: ['displayName'],
      message: 'Enter a display name.',
    });
  if (v.password.length < 12)
    ctx.addIssue({
      code: 'custom',
      path: ['password'],
      message: 'Use at least 12 characters.',
    });
});
type Fields = z.infer<typeof basic>;
export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const isNew = mode === 'register';
  const navigate = useNavigate();
  const q = useQueryClient();
  const loc = useLocation();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Fields>({ resolver: zodResolver(isNew ? registration : basic) });
  const action = useMutation({
    mutationFn: async (values: Fields) =>
      readUser(
        await api(`/auth/${mode}`, {
          method: 'POST',
          data: isNew
            ? values
            : { email: values.email, password: values.password },
        }),
      ),
    onSuccess: async (user) => {
      await switchSession(q, user);
      navigate(landingFor(user), { replace: true });
    },
  });
  return (
    <main className="zc-account zc-account-entry" id="main-content">
      <section className="zc-auth-box" aria-labelledby="auth-title">
        <div className="zc-auth-heading">
          <h1 id="auth-title">
            {isNew ? 'Create a worker account' : 'Sign in'}
          </h1>
          <p>
            {isNew
              ? 'Choose a demo name and email. No identity documents or bank details are needed.'
              : 'Use the email and password for your worker or operator account.'}
          </p>
        </div>
        {!isNew && loc.state?.expired && (
          <p className="zc-message" role="status">
            Your session has ended. Sign in to continue.
          </p>
        )}
        <form
          noValidate
          className="zc-form"
          onSubmit={handleSubmit((values) => action.mutate(values))}
        >
          {isNew && (
            <div>
              <label htmlFor="displayName">Display name</label>
              <input
                id="displayName"
                type="text"
                autoComplete="nickname"
                maxLength={80}
                aria-invalid={!!errors.displayName}
                aria-describedby={errors.displayName ? 'name-error' : undefined}
                {...register('displayName')}
              />
              {errors.displayName && (
                <span id="name-error" className="zc-issue">
                  {errors.displayName.message}
                </span>
              )}
            </div>
          )}
          <div>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              maxLength={254}
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'email-error' : undefined}
              {...register('email')}
            />
            {errors.email && (
              <span id="email-error" className="zc-issue">
                {errors.email.message}
              </span>
            )}
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete={isNew ? 'new-password' : 'current-password'}
              aria-invalid={!!errors.password}
              aria-describedby={
                errors.password
                  ? 'password-error'
                  : isNew
                    ? 'password-help'
                    : undefined
              }
              {...register('password')}
            />
            {errors.password ? (
              <span id="password-error" className="zc-issue">
                {errors.password.message}
              </span>
            ) : (
              isNew && (
                <span id="password-help" className="zc-hint">
                  At least 12 characters. Use a password you don’t use
                  elsewhere.
                </span>
              )
            )}
          </div>
          {action.isError && (
            <p role="alert" className="zc-issue">
              {errorText(action.error)}
            </p>
          )}
          <Button type="submit" disabled={action.isPending}>
            {action.isPending
              ? isNew
                ? 'Creating account…'
                : 'Signing in…'
              : isNew
                ? 'Create account'
                : 'Sign in'}
          </Button>
        </form>
        <p className="zc-form-foot">
          {isNew ? 'Already registered?' : 'New to ZyloCover?'}{' '}
          <Link to={isNew ? '/login' : '/register'}>
            {isNew ? 'Sign in' : 'Create a worker account'}
          </Link>
        </p>
      </section>
    </main>
  );
}
