'use client';

import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type ReactNode,
} from 'react';
import styles from './ui.styles';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
  pending?: boolean;
  pendingLabel?: string;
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
      className={`${styles.button} ${variant === 'danger' ? styles.dangerButton : styles[variant]} ${className}`}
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
        <p className={styles.hint} id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className={styles.fieldError} id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> &
  FieldProps & {
    type?:
      | 'text'
      | 'email'
      | 'password'
      | 'tel'
      | 'date'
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
    <div className={styles.field}>
      <label htmlFor={controlId}>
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
        className={`${styles.control} ${className}`}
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
    <div className={styles.field}>
      <label htmlFor={controlId}>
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
        className={`${styles.control} ${className}`}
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
    <div className={styles.field}>
      <label className={styles.checkbox} htmlFor={controlId}>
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
          className={className}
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
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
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
      role={kind === 'error' ? 'alert' : 'status'}
      aria-atomic="true"
      className={`${styles.feedback} ${styles[kind === 'error' ? 'danger' : 'info']}`}
    >
      {children}
    </div>
  );
}
