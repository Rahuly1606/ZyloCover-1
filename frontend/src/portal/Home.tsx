import {
  CloudSun,
  ArrowUpRight,
  MapPin,
  Radio,
  Wallet,
  SlidersHorizontal,
} from 'lucide-react';
import { Link, useLocation, useOutletContext } from 'react-router-dom';
import { occupationText, type User } from '../account/session';
import { Card } from '../ui';
import { CoveragePanel, OperationsPanel } from './Pulse';
import { LatestPayout } from '../payments/Payouts';

export default function Home() {
  const user = useOutletContext<User>(),
    loc = useLocation();
  if (user.role === 'admin')
    return (
      <section className="zc-panel-body">
        <h1>Operator overview</h1>
        <p className="zc-lead">Signed in as {user.displayName}.</p>
        <OperationsPanel id={user.id} />
        <div className="zc-desk-links">
          {(
            [
              [
                'events',
                Radio,
                'Track events',
                'Inspect observations and disruption records.',
              ],
              [
                'payouts',
                Wallet,
                'Review payouts',
                'Check simulated payments and their status.',
              ],
              [
                'weekly-pricing',
                SlidersHorizontal,
                'Manage rates',
                'Review weekly premiums and plan settings.',
              ],
            ] as const
          ).map(([path, Icon, title, hint]) => (
            <Link key={path} to={'/admin/' + path} className="zc-card">
              <Icon aria-hidden size={24} />
              <ArrowUpRight aria-hidden size={18} />
              <strong>{title}</strong>
              <span>{hint}</span>
            </Link>
          ))}
        </div>
        <Card>
          <h2>Account access</h2>
          <dl className="zc-readout">
            <div>
              <dt>Role</dt>
              <dd>Administrator</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
          </dl>
          <Link className="zc-inline-link" to="/admin/audit">
            Inspect the audit log
          </Link>
        </Card>
      </section>
    );
  return (
    <section className="zc-panel-body">
      <h1>Worker overview</h1>
      <p className="zc-lead">Your demo workspace, {user.displayName}.</p>
      {loc.state?.profileSaved && (
        <p role="status" className="zc-message">
          Work profile saved.
        </p>
      )}
      {user.profile && (
        <section className="zc-shift-overview">
          <div>
            <span>
              <MapPin size={16} /> Work area
            </span>
            <h2>Your shift in {user.profile.city}</h2>
          </div>
          <div>
            <Link to="/worker/forecast">
              <CloudSun size={19} /> 72-hour outlook
            </Link>
            <Link to="/worker/benefit-calculator">
              Weekly cover <ArrowUpRight size={17} />
            </Link>
          </div>
        </section>
      )}
      <CoveragePanel id={user.id} />
      <div className="zc-summary">
        <div>
          <LatestPayout />
          <p className="zc-subnote">
            Seasonal risk estimates are available in the benefit calculator
            where enough history exists. Policy rules determine simulated
            payouts.
          </p>
        </div>
        <Card>
          <h2>Your work profile</h2>
          {user.profile ? (
            <>
              <dl className="zc-readout">
                <div>
                  <dt>Working city</dt>
                  <dd>{user.profile.city}</dd>
                </div>
                <div>
                  <dt>Occupation</dt>
                  <dd>{occupationText[user.profile.occupation]}</dd>
                </div>
                <div>
                  <dt>Platform</dt>
                  <dd>{user.profile.platform}</dd>
                </div>
              </dl>
              <div className="zc-actions">
                <Link to="/worker/plans" className="zc-inline-link">
                  Browse plans for your work profile
                </Link>
                <Link to="/worker/profile" className="zc-inline-link">
                  Edit work profile
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="zc-subnote">
                No work profile yet. Set a city, occupation and platform for the
                simulation.
              </p>
              <Link to="/worker/profile" className="zc-inline-link">
                Complete work profile
              </Link>
            </>
          )}
        </Card>
      </div>
    </section>
  );
}
