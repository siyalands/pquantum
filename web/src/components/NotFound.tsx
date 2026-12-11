import { Link } from '../router';
import { Empty } from './ui';

export function NotFound({ path }: { path: string }) {
  return (
    <div className="wrap section">
      <Empty title="Page not found" action={<Link to="/" className="btn plain">Home</Link>}>There is nothing at {path.slice(0, 80)}.</Empty>
    </div>
  );
}
