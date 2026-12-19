import { useOutletContext } from 'react-router-dom';
import type { User } from '../account/session';
import { PreviewHeading } from './WeeklySheet';
import { WeeklyPreview } from './PreviewQuote';

export default function WorkerBenefitCalculator() {
  const user = useOutletContext<User>();
  return (
    <section className="zc-panel-body zc-week-page">
      <PreviewHeading
        title="Benefit calculator"
        description="Compare proposed weekly plans for your city. See the simulated weekly price, what would be covered and how limits would apply. Eligible one-week quotes can be activated separately."
      />
      <WeeklyPreview city={user.profile?.city} />
    </section>
  );
}
