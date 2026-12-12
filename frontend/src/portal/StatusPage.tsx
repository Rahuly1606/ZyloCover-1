import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { readReadiness } from '../health';
import { Card, Button } from '../ui';

export default function StatusPage() {
  const readiness = useQuery({
    queryKey: ['readiness'],
    queryFn: ({ signal }) => readReadiness(signal),
    retry: false,
    refetchOnWindowFocus: true,
    networkMode: 'always',
  });
  const checking = readiness.isFetching;
  return (
    <main id="main-content" className="zc-account zc-panel-body">
      <h1>Service status</h1>
      <p className="zc-lead">
        Check whether ZyloCover can reach the backend and its database.
      </p>
      <Card>
        <div role="status" aria-live="polite">
          <h2>
            {checking
              ? 'Checking connection…'
              : readiness.isSuccess
                ? 'API is ready'
                : 'Cannot confirm readiness'}
          </h2>
          <p className="zc-subnote">
            {checking
              ? 'Requesting the latest status.'
              : readiness.isSuccess
                ? 'The database answered the backend readiness check.'
                : 'Check that the backend and MongoDB are running, then try again.'}
          </p>
        </div>
        <Button
          type="button"
          onClick={() => void readiness.refetch()}
          disabled={checking}
        >
          <RefreshCw size={16} aria-hidden="true" /> Check again
        </Button>
      </Card>
      <Link className="zc-inline-link" to="/">
        Return to ZyloCover
      </Link>
    </main>
  );
}
