import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
  type TableHTMLAttributes,
} from 'react';
import { AlertCircle, Inbox, X } from 'lucide-react';

type Tone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'error'
  | 'live'
  | 'simulated';
type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';
const cn = (...parts: (string | undefined | false)[]) =>
  parts.filter(Boolean).join(' ');

export function Button({
  variant = 'primary',
  type = 'button',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      {...props}
      type={type}
      className={cn('zc-button', `zc-button--${variant}`, className)}
    />
  );
}
export function Card({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...props} className={cn('zc-card', className)}>
      {children}
    </div>
  );
}
export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      {...props}
      className={cn('zc-badge', `zc-badge--${tone}`, className)}
    />
  );
}
export function Table({
  caption,
  headers,
  className,
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & {
  caption?: ReactNode;
  headers?: ReactNode[];
}) {
  return (
    <div className="zc-table-wrap">
      <table {...props} className={cn('zc-table', className)}>
        {caption && <caption>{caption}</caption>}
        {headers && (
          <thead>
            <tr>
              {headers.map((header, i) => (
                <th key={i} scope="col">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
        )}
        {children}
      </table>
    </div>
  );
}
export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const dia = useRef<HTMLDialogElement>(null);
  const titleId = useId(),
    descId = useId();
  useEffect(() => {
    const dialog = dia.current;
    if (!open || !dialog) return;
    const previous = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    const first = dialog.querySelector<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
    );
    (first ?? dialog).focus();
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={dia}
      className="zc-dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.key !== 'Tab') return;
        const els = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
          ),
        ).filter(
          (el) => !el.hidden && el.getAttribute('aria-hidden') !== 'true',
        );
        const first = els.at(0),
          last = els.at(-1);
        if (!first) {
          e.preventDefault();
          return;
        }
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === e.currentTarget)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="zc-dialog-head">
        <h2 id={titleId}>{title}</h2>
        <Button variant="quiet" aria-label="Close dialog" onClick={onClose}>
          <X aria-hidden="true" size={19} />
        </Button>
      </div>
      {description && (
        <p id={descId} className="zc-muted">
          {description}
        </p>
      )}
      {children}
      {footer && <div className="zc-actions">{footer}</div>}
    </dialog>
  );
}
export function Toast({
  children,
  tone = 'info',
  onDismiss,
}: {
  children: ReactNode;
  tone?: Tone;
  onDismiss?: () => void;
}) {
  const isError = tone === 'error' || tone === 'danger';
  return (
    <div
      className={cn('zc-toast', `zc-badge--${tone}`)}
      role={isError ? 'alert' : 'status'}
      aria-atomic="true"
    >
      <span>{children}</span>
      {onDismiss && (
        <Button
          variant="quiet"
          aria-label="Dismiss message"
          onClick={onDismiss}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
type ChildField = {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
};
export function Field({
  label,
  children,
  hint,
  error,
  htmlFor,
  id,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  id?: string;
  className?: string;
}) {
  const generated = useId();
  const control = isValidElement<ChildField>(children) ? children : null;
  const controlId = htmlFor ?? id ?? control?.props.id ?? `field-${generated}`;
  const hintId = `${controlId}-hint`,
    errorId = `${controlId}-error`;
  const description =
    [control?.props['aria-describedby'], hint && hintId, error && errorId]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <div className={cn('zc-field', className)}>
      <label htmlFor={controlId}>{label}</label>
      {control
        ? cloneElement(control, {
            id: controlId,
            'aria-describedby': description,
            'aria-invalid': error ? true : control.props['aria-invalid'],
          })
        : children}
      {hint && (
        <p id={hintId} className="zc-field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="zc-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function Skeleton({
  label = 'Loading',
  lines = 2,
}: {
  label?: string;
  lines?: number;
}) {
  return (
    <div className="zc-skeleton" role="status" aria-label={label}>
      <span className="zc-sr">{label}</span>
      {Array.from({ length: Math.max(1, Math.min(6, lines)) }, (_, i) => (
        <i aria-hidden="true" key={i} />
      ))}
    </div>
  );
}
export function EmptyState({
  title = 'Nothing here yet',
  description,
  children,
  action,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="zc-state">
      <Inbox size={24} aria-hidden="true" />
      <div>
        <h3>{title}</h3>
        {description && <p>{description}</p>}
        {children}
        {action && <div className="zc-state-action">{action}</div>}
      </div>
    </div>
  );
}
export function ErrorState({
  title = 'Could not load this view',
  message,
  description,
  children,
  onRetry,
}: {
  title?: ReactNode;
  message?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="zc-state zc-state--error" role="alert">
      <AlertCircle size={24} aria-hidden="true" />
      <div>
        <h3>{title}</h3>
        <p>{message ?? description ?? 'Check the connection and try again.'}</p>
        {children}
        {onRetry && (
          <Button
            variant="secondary"
            className="zc-state-action"
            onClick={onRetry}
          >
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
export function StatTile({
  label,
  value,
  note,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <dl className="zc-stat">
      <dt>{label}</dt>
      <dd className="zc-stat-value">{value}</dd>
      {note && <dd className="zc-muted">{note}</dd>}
    </dl>
  );
}
export function ChartFrame({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  return (
    <figure className="zc-chart" aria-labelledby={uid}>
      <figcaption>
        <h3 id={uid}>{title}</h3>
        {description && <p>{description}</p>}
      </figcaption>
      <div className="zc-chart-inner">{children}</div>
    </figure>
  );
}
