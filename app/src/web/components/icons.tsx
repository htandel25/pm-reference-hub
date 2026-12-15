// Simple line icons (one stroke weight, currentColor) so nothing introduces off-palette colour.
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 18): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'square',
  strokeLinejoin: 'miter',
  'aria-hidden': true,
});

export const IconPlus = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 5v14M5 12h14" /></svg>);
export const IconPaperclip = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M21 11.5 12.5 20a5 5 0 0 1-7-7L14 4.5a3.5 3.5 0 0 1 5 5L10.5 18a2 2 0 0 1-3-3L15 7.5" /></svg>);
export const IconSend = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 19V5M6 11l6-6 6 6" /></svg>);
export const IconStop = ({ size, ...p }: P) => (<svg {...base(size)} {...p} fill="currentColor" stroke="none"><rect x="6" y="6" width="12" height="12" /></svg>);
export const IconChevron = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m9 6 6 6-6 6" /></svg>);
export const IconChevronDown = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m6 9 6 6 6-6" /></svg>);
export const IconSettings = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>);
export const IconDots = ({ size, ...p }: P) => (<svg {...base(size)} {...p} fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>);
export const IconX = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>);
export const IconCheck = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m5 12 5 5 9-10" /></svg>);
export const IconFile = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M14 3H6v18h12V7z" /><path d="M14 3v4h4" /></svg>);
export const IconSearch = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></svg>);
export const IconBook = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 4h7v16H4zM13 4h7v16h-7z" /></svg>);
export const IconGlobe = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></svg>);
export const IconBlock = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="m6 6 12 12" /></svg>);
export const IconSync = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M20 12a8 8 0 0 1-14 5.3M4 12A8 8 0 0 1 18 6.7" /><path d="M18 3v4h-4M6 21v-4h4" /></svg>);
export const IconFolder = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3 6h7l2 2h9v11H3z" /></svg>);
export const IconMenu = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 6h16M4 12h16M4 18h16" /></svg>);
export const IconCopy = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M8 8h12v12H8z" /><path d="M16 8V4H4v12h4" /></svg>);
export const IconExternal = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" /></svg>);
export const IconBrain = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 18h4V10H4zM10 18h4V6h-4zM16 18h4V3h-4z" /></svg>);
export const IconSpark = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /></svg>);

/** The primary Horizontal logo, copied verbatim from the brand guidelines (via index.html). */
export function HztlLogo({ className }: { className?: string }) {
  return (
    <svg className={className} role="img" aria-label="Horizontal" viewBox="0 0 233.95 119.29">
      <path
        fill="currentColor"
        d="M37.76 25.75L37.76 4.29L52.12 4.29L52.12 59.94L37.76 59.94L37.76 37.13L17.03 37.13L17.03 59.94L2.67 59.94L2.67 4.29L17.03 4.29L17.03 25.75L37.76 25.75M103.72 41.03C103.72 53.85 93.16 61.18 81.07 61.18C68.98 61.18 58.42 53.95 58.42 41.03C58.42 28.1 68.98 20.81 81.07 20.81C93.16 20.81 103.72 28.1 103.72 41.03M72.49 41.03C72.49 45.83 75.64 49.5 81.07 49.5C86.5 49.5 89.65 45.8 89.65 41.03C89.65 36.38 86.5 32.45 81.07 32.45C75.64 32.45 72.49 36.38 72.49 41.03M123.05 28.27L123.18 28.27C125.75 23.62 130.13 21.56 135.33 21.56L137.9 21.56L137.9 34.48C136.08 33.44 134.29 33.24 132.24 33.24C124.84 33.24 123.02 38.18 123.02 44.69L123.02 59.97L109.66 59.97L109.66 22.12L123.02 22.12L123.02 28.3L123.05 28.27M158.3 7.52C158.3 11.65 154.92 15.05 150.83 15.05C146.73 15.05 143.35 11.65 143.35 7.52C143.35 3.4 146.73 0 150.83 0C154.92 0 158.3 3.4 158.3 7.52M157.49 59.9L144.13 59.9L144.13 22.05L157.49 22.05L157.49 59.9M233.94 30.69L233.94 41.75L167.04 41.75L167.04 30.69L233.94 30.69M38.11 106.89L38.11 118.04L0 118.04L17.68 91.35L2.34 91.35L2.34 80.19L39.87 80.19L22.29 106.89L38.11 106.89M87.27 99.13C87.27 111.96 76.71 119.29 64.63 119.29C52.54 119.29 41.98 112.06 41.98 99.13C41.98 86.21 52.54 78.91 64.63 78.91C76.71 78.91 87.27 86.21 87.27 99.13M56.05 99.13C56.05 103.94 59.2 107.61 64.63 107.61C70.05 107.61 73.2 103.91 73.2 99.13C73.2 94.36 70.05 90.56 64.63 90.56C59.2 90.56 56.05 94.49 56.05 99.13M106.64 85.03L106.77 85.03C109.86 80.45 113.59 78.91 118.79 78.91C128.9 78.91 132.92 85.33 132.92 94.62L132.92 118.01L119.57 118.01L119.57 99.56C119.57 95.93 120.16 89.58 113.56 89.58C108.13 89.58 106.61 93.64 106.61 98.35L106.61 117.98L93.25 117.98L93.25 80.12L106.61 80.12L106.61 85L106.64 85.03M157.58 118.04L144.26 118.04L144.26 91.24L137.37 91.24L137.37 80.19L144.26 80.19L144.26 68.83L157.58 68.83L157.58 80.19L165.12 80.19L165.12 91.24L157.58 91.24L157.58 118.04M211.72 118.04L198.36 118.04L198.36 113.82L198.2 113.82C195.86 117.58 191.25 119.29 186.83 119.29C175.68 119.29 167.85 109.93 167.85 99.07C167.85 88.21 175.55 78.91 186.7 78.91C191.02 78.91 195.57 80.55 198.36 83.85L198.36 80.16L211.72 80.16L211.72 118.01L211.72 118.04M181.66 99.17C181.66 103.97 184.81 107.64 190.24 107.64C195.67 107.64 198.82 103.94 198.82 99.17C198.82 94.52 195.67 90.59 190.24 90.59C184.81 90.59 181.66 94.52 181.66 99.17M233.95 118.04L220.59 118.04L220.59 56.79L233.95 56.79L233.95 118.04"
      />
    </svg>
  );
}

/** Small "H" bug used for Claude's avatar (the H from the logo). */
export function HBug() {
  return (
    <svg viewBox="0 0 54 60" aria-hidden="true">
      <path fill="currentColor" d="M37.76 25.75L37.76 4.29L52.12 4.29L52.12 59.94L37.76 59.94L37.76 37.13L17.03 37.13L17.03 59.94L2.67 59.94L2.67 4.29L17.03 4.29L17.03 25.75L37.76 25.75" />
    </svg>
  );
}
