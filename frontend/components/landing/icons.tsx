// Shared inline icons for the Levly landing. All vector, no raster assets.

/** The Levly mark: two level bars on a near-black tile (used only where a small icon is needed). */
export function LevlyMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="levly-mark-fill" x1="16" x2="16" y1="0" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#3a3a3c" />
          <stop offset="1" stopColor="#1d1d1f" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#levly-mark-fill)" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" stroke="white" strokeOpacity="0.18" />
      <rect x="8" y="11" width="16" height="3.2" rx="1.6" fill="white" />
      <rect x="8" y="17.8" width="16" height="3.2" rx="1.6" fill="white" fillOpacity="0.72" />
    </svg>
  );
}

export const Shield = () => (
  <svg fill="none" height="22" viewBox="0 0 22 22" width="22" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path clipRule="evenodd" d="M11 19.3332C15.1421 19.3332 18.5 15.9753 18.5 11.8332V7.08984C18.5 6.0966 17.912 5.19756 17.002 4.79945L12.002 2.61195C11.3632 2.33248 10.6368 2.33247 9.99795 2.61195L4.99795 4.79945C4.08798 5.19756 3.5 6.0966 3.5 7.08984V11.8332C3.5 15.9753 6.85786 19.3332 11 19.3332ZM14.0893 9.9224C14.4147 9.59696 14.4147 9.06932 14.0893 8.74388C13.7638 8.41845 13.2362 8.41845 12.9107 8.74388L10.1667 11.488L9.08926 10.4106C8.76382 10.0851 8.23618 10.0851 7.91074 10.4106C7.58531 10.736 7.58531 11.2636 7.91074 11.5891L9.57741 13.2557C9.90285 13.5812 10.4305 13.5812 10.7559 13.2557L14.0893 9.9224Z" fill="currentColor" fillRule="evenodd" />
  </svg>
);

export const ChevronRight = ({ size = 20, className }: { size?: number; className?: string }) => (
  <svg fill="none" height={size} viewBox="0 0 24 24" width={size} className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path fill="currentColor" clipRule="evenodd" fillRule="evenodd" d="M9.29289 7.29289C9.68342 6.90237 10.3166 6.90237 10.7071 7.29289L13.6464 10.2322C14.6228 11.2085 14.6228 12.7915 13.6464 13.7678L10.7071 16.7071C10.3166 17.0976 9.68342 17.0976 9.29289 16.7071C8.90237 16.3166 8.90237 15.6834 9.29289 15.2929L12.2322 12.3536C12.4275 12.1583 12.4275 11.8417 12.2322 11.6464L9.29289 8.70711C8.90237 8.31658 8.90237 7.68342 9.29289 7.29289Z" />
  </svg>
);

export const ButtonArrow = () => (
  <svg fill="none" height="20" viewBox="0 0 21 20" width="21" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M8.8335 13.3332L11.5776 10.5891C11.903 10.2637 11.903 9.73602 11.5776 9.41058L8.8335 6.6665" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
  </svg>
);

/** Small line icons used in nav panels, the dock and feature lists (24px grid, stroke = currentColor). */
const P: Record<string, React.ReactNode> = {
  quote: (<><path d="M6 3.5h8.5L19 8v12.5H6z" /><path d="M14.5 3.5V8H19" /><path d="M9 12h7M9 15.5h4.5" /></>),
  window: (<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  refund: (<><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 4.5v3.7h3.7" /><path d="M9.5 12h5" /></>),
  finder: (<><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /><path d="M8 10.5h5" /></>),
  lock: (<><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /><path d="M12 14v2.5" /></>),
  ens: (<><path d="M12 3.5l7 4v9l-7 4-7-4v-9z" /><path d="M9 12h6M12 9v6" /></>),
  hook: (<><path d="M8 4v8a4 4 0 0 0 8 0V9" /><path d="M13.5 11.5L16 9l2.5 2.5" /></>),
  github: (<><path d="M9 19c-4 1.3-4-2-5.5-2.5M14.5 21v-3.2c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6 0C6.3 3.1 5.3 3.4 5.3 3.4a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 3.9 9.8c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" /></>),
};

export function LineIcon({ name, size = 24, className }: { name: keyof typeof P | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      {P[name]}
    </svg>
  );
}
