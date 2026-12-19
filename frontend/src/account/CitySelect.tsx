import {
  forwardRef,
  useRef,
  useState,
  useEffect,
  useImperativeHandle,
  type ComponentPropsWithoutRef,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, MapPin, X } from 'lucide-react';
import { flushSync } from 'react-dom';
import { api } from '../api';
import { cities } from './session';
import './workAreas.css';

type Directory = {
  areas: { name: string; state: string; alias: string }[];
  count: number;
  total: number;
};
const featured = [
  ...cities,
  'Hyderabad',
  'Pune',
  'Kolkata',
  'Ahmedabad',
  'Jaipur',
  'Surat',
  'Lucknow',
  'Indore',
  'Kochi',
  'Coimbatore',
  'Noida',
  'Gurugram',
];
export function AreaSearch({ onPick }: { onPick: (name: string) => void }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timeout = setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, 230);
    return () => clearTimeout(timeout);
  }, [text]);
  const result = useQuery({
    queryKey: ['work-areas', q, page],
    queryFn: ({ signal }) =>
      api<Directory>('/environment/areas', { params: { q, page }, signal }),
    staleTime: 86400000,
    retry: 1,
  });
  return (
    <div className="zc-area-search">
      <div className="zc-area-input">
        <Search size={18} aria-hidden />
        <input
          autoFocus
          aria-label="Search Indian cities and towns"
          autoComplete="off"
          type="search"
          placeholder="City, town or state"
          value={text}
          maxLength={90}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (
                result.data?.count === 1 &&
                result.data.areas[0] &&
                q === text.trim()
              )
                onPick(result.data.areas[0].name);
            }
          }}
        />
      </div>
      <div role="status">
        {result.isError ? (
          <button type="button" onClick={() => void result.refetch()}>
            Could not load cities. Retry
          </button>
        ) : result.isPending || q !== text.trim() ? (
          'Finding locations...'
        ) : result.data.count ? (
          'Showing ' +
          (1 + (page - 1) * 40) +
          ' to ' +
          ((page - 1) * 40 + result.data.areas.length) +
          ' of ' +
          result.data.count.toLocaleString('en-IN') +
          ' locations'
        ) : (
          'No match. Try another spelling or nearby town.'
        )}
      </div>
      {result.data && result.data.count > 40 && (
        <div className="zc-area-pages">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page * 40 >= result.data.count}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
      <div key={q + page} className="zc-area-results">
        {q === text.trim() &&
          result.data?.areas.map(({ name, state, alias }) => (
            <button key={name} type="button" onClick={() => onPick(name)}>
              <MapPin size={17} aria-hidden />
              <span>
                {name}
                {alias && <small> ({alias})</small>}
              </span>
              <small>{state}</small>
            </button>
          ))}
      </div>
    </div>
  );
}
export const CitySelect = forwardRef<
  HTMLSelectElement,
  ComponentPropsWithoutRef<'select'>
>(function CitySelect({ children, ...props }, ref) {
  const select = useRef<HTMLSelectElement>(null);
  useImperativeHandle(ref, () => select.current!, []);
  const [extra, setExtra] = useState('');
  const [open, setOpen] = useState(false);
  const names = new Set(
    [
      ...featured,
      String(props.value ?? props.defaultValue ?? ''),
      extra,
    ].filter(Boolean),
  );
  function choose(name: string) {
    flushSync(() => {
      setExtra(name);
      setOpen(false);
    });
    const el = select.current!;
    el.value = name;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.focus();
  }
  return (
    <div
      className="zc-area"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          setOpen(false);
          select.current?.focus();
        }
      }}
    >
      <select {...props} ref={select}>
        {children}
        {[...names].map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <button
        className="zc-area-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <X size={15} /> : <Search size={15} />}
        {open ? 'Close search' : 'Search all cities and towns'}
      </button>
      {open && <AreaSearch onPick={choose} />}
    </div>
  );
});
