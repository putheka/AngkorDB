/** The temple from the app icon, drawn for small sizes: a roof, three columns, two steps. */
export function AngkorMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className={className}>
      <path d="M10 1.8 18 6.6v1.3H2V6.6z" className="fill-success-solid" />
      <path d="M3.6 9h2.6v4.9H3.6zM8.7 9h2.6v4.9H8.7zM13.8 9h2.6v4.9h-2.6z" fill="currentColor" />
      <path d="M2.8 15h14.4v1.5H2.8zM1.4 17.4h17.2V19H1.4z" className="fill-success-solid" />
    </svg>
  );
}
