import { CitySelect } from '../account/CitySelect';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { api, errorText } from '../api';
import {
  occupations,
  occupationText,
  profileSchema,
  readUser,
  sessionKey,
  type Profile,
  type User,
} from './session';
import { Button } from '../ui';

export default function ProfilePage() {
  const user = useOutletContext<User>(),
    navigate = useNavigate(),
    q = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Profile>({
    resolver: zodResolver(profileSchema),
    defaultValues: user.profile ?? { platform: '' },
  });
  const save = useMutation({
    mutationFn: async (profile: Profile) =>
      readUser(await api('/me/profile', { method: 'PATCH', data: profile })),
    onSuccess: (user) => {
      q.setQueryData(sessionKey, user);
      navigate('/worker', { replace: true, state: { profileSaved: true } });
    },
  });
  return (
    <div className="zc-panel-body">
      {!user.profile && (
        <p className="zc-kicker">Account created · Next, set your work area</p>
      )}
      <h1>{user.profile ? 'Work profile' : 'Complete your work profile'}</h1>
      <p className="zc-lead">
        Set the city and type of work you want to use in this simulation. Use a
        fictional platform if you prefer.
      </p>
      <form
        className="zc-form zc-profile-form"
        noValidate
        onSubmit={handleSubmit((v) => save.mutate(v))}
      >
        <div>
          <label htmlFor="occupation">Occupation</label>
          <select
            id="occupation"
            defaultValue={user.profile?.occupation ?? ''}
            aria-invalid={!!errors.occupation}
            aria-describedby={
              errors.occupation ? 'occupation-error' : undefined
            }
            {...register('occupation')}
          >
            <option value="" disabled>
              Choose an occupation
            </option>
            {occupations.map((o) => (
              <option key={o} value={o}>
                {occupationText[o]}
              </option>
            ))}
          </select>
          {errors.occupation && (
            <span className="zc-issue" id="occupation-error">
              {errors.occupation.message}
            </span>
          )}
        </div>
        <div>
          <label htmlFor="platform">Platform</label>
          <input
            id="platform"
            maxLength={80}
            autoComplete="off"
            aria-invalid={!!errors.platform}
            aria-describedby={errors.platform ? 'platform-error' : undefined}
            {...register('platform')}
          />
          {errors.platform && (
            <span className="zc-issue" id="platform-error">
              {errors.platform.message}
            </span>
          )}
        </div>
        <div>
          <label htmlFor="city">Working city</label>
          <CitySelect
            id="city"
            defaultValue={user.profile?.city ?? ''}
            aria-invalid={!!errors.city}
            aria-describedby={errors.city ? 'city-error' : undefined}
            {...register('city')}
          >
            <option value="" disabled>
              Choose a city
            </option>
          </CitySelect>
          {errors.city && (
            <span className="zc-issue" id="city-error">
              {errors.city.message}
            </span>
          )}
        </div>
        {save.isError && (
          <p role="alert" className="zc-issue">
            {errorText(save.error)}
          </p>
        )}
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving profile…' : 'Save profile'}
        </Button>
      </form>
    </div>
  );
}
