'use client';

import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';

const buttonVariants = {
  primary:
    'border-transparent text-surface bg-primary enabled:hover:bg-primary-hover',
  secondary:
    'text-primary bg-surface border-control-border enabled:hover:bg-surface-soft',
  danger: 'border-transparent text-surface bg-danger',
} as const;
const toneClasses = {
  neutral: 'text-text-muted bg-surface-soft',
  success: 'text-success [background:#edf6f0]',
  warning: 'text-warning [background:#fff5e5]',
  danger: 'text-danger [background:#fff0ed]',
  info: 'text-info [background:#edf4fa]',
} as const;
const controlClassName =
  'focus-visible:[outline:3px_solid_var(--color-primary)] focus-visible:[outline-offset:3px] w-full min-w-0 min-h-[44px] p-3 text-text bg-surface border border-solid border-control-border rounded-control [font-family:inherit] text-[length:inherit] leading-[1.5] disabled:text-text-muted disabled:bg-surface-soft aria-invalid:border-2 aria-invalid:border-solid aria-invalid:border-danger';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: 'primary' | 'secondary' | 'danger';
  pending?: boolean;
  pendingLabel?: ReactNode;
};
export function Button({
  type = 'button',
  variant = 'primary',
  pending = false,
  pendingLabel = 'Memproses…',
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={`min-h-[44px] min-w-[44px] max-w-full p-[0.65rem_1rem] border border-solid rounded-control [font-family:inherit] text-[length:inherit] font-semibold leading-[1.5] wrap-anywhere cursor-pointer [transition:background-color_150ms_ease] disabled:text-text-muted disabled:bg-surface-soft disabled:border-control-border disabled:cursor-default focus-visible:[outline:3px_solid_var(--color-primary)] focus-visible:[outline-offset:3px] motion-reduce:[transition:none] ${buttonVariants[variant]} ${className}`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
type FieldProps = { label: string; hint?: string; error?: string };
function descriptions(
  id: string,
  hint?: string,
  error?: string,
  provided?: string,
) {
  return (
    [provided, hint ? `${id}-hint` : '', error ? `${id}-error` : '']
      .filter(Boolean)
      .join(' ') || undefined
  );
}
function FieldNotes({
  id,
  hint,
  error,
}: {
  id: string;
  hint?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <>
      {hint && (
        <p
          className="m-0 text-[0.9375rem] leading-[1.6] text-text-muted"
          id={`${id}-hint`}
        >
          {hint}
        </p>
      )}
      {error && (
        <p
          className="m-0 text-[0.9375rem] leading-[1.6] text-danger"
          id={`${id}-error`}
          role="alert"
        >
          {error}
        </p>
      )}
    </>
  );
}
type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> &
  FieldProps & {
    ref?: Ref<HTMLInputElement>;
    type?:
      | 'text'
      | 'email'
      | 'password'
      | 'tel'
      | 'date'
      | 'datetime-local'
      | 'month'
      | 'number'
      | 'search'
      | 'url';
  };
export function TextField({
  id,
  label,
  hint,
  error,
  className = '',
  ...props
}: TextFieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  return (
    <div className="grid content-start gap-2 min-w-0 my-5">
      <label className="font-semibold leading-[1.5]" htmlFor={controlId}>
        {label}
        {props.required && <span> (wajib)</span>}
      </label>
      <input
        {...props}
        id={controlId}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={descriptions(
          controlId,
          hint,
          error,
          props['aria-describedby'],
        )}
        className={`${controlClassName} ${className}`}
      />
      <FieldNotes id={controlId} hint={hint} error={error} />
    </div>
  );
}
export function SelectField({
  id,
  label,
  hint,
  error,
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & FieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  return (
    <div className="grid content-start gap-2 min-w-0 my-5">
      <label className="font-semibold leading-[1.5]" htmlFor={controlId}>
        {label}
        {props.required && <span> (wajib)</span>}
      </label>
      <select
        {...props}
        id={controlId}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={descriptions(
          controlId,
          hint,
          error,
          props['aria-describedby'],
        )}
        className={`${controlClassName} ${className}`}
      >
        {children}
      </select>
      <FieldNotes id={controlId} hint={hint} error={error} />
    </div>
  );
}
export function CheckboxField({
  id,
  label,
  hint,
  error,
  className = '',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & FieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  return (
    <div className="grid content-start gap-2 min-w-0 my-5">
      <label
        className="flex items-center gap-3 min-h-[44px] font-semibold leading-[1.5]"
        htmlFor={controlId}
      >
        <input
          {...props}
          id={controlId}
          type="checkbox"
          aria-invalid={error ? true : props['aria-invalid']}
          aria-describedby={descriptions(
            controlId,
            hint,
            error,
            props['aria-describedby'],
          )}
          className={`shrink-0 w-5 h-5 accent-primary focus-visible:[outline:3px_solid_var(--color-primary)] focus-visible:outline-offset-3 ${className}`}
        />
        {label}
        {props.required && <span> (wajib)</span>}
      </label>
      <FieldNotes id={controlId} hint={hint} error={error} />
    </div>
  );
}
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-block border border-solid border-current rounded-[0.5rem] p-[0.2rem_0.6rem] text-[0.875rem] font-semibold leading-[1.5] ${toneClasses[tone]}`}
    >
      {children}
    </span>
  );
}
export function Feedback({
  kind,
  children,
}: {
  kind: 'loading' | 'empty' | 'error' | 'notice';
  children: ReactNode;
}) {
  return (
    <div
      data-feedback={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-atomic="true"
      className={`my-4 p-4 border border-solid border-current border-s-4 rounded-control leading-[1.7] wrap-anywhere ${toneClasses[kind === 'error' ? 'danger' : 'info']}`}
    >
      {children}
    </div>
  );
}
