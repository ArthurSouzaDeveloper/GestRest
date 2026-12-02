/**
 * Símbolo do GestRest: um "G" aberto que também lê como um prato visto de cima com o
 * talher atravessando — desenhado em traço único pra funcionar pequeno (16px) e em cima
 * do verde-petróleo ou da navegação escura.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#0E5E57" />
      <path
        d="M22.6 11.2A8 8 0 1 0 24 16h-7.2"
        fill="none"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="2.1" fill="#7FD3C5" />
    </svg>
  );
}
