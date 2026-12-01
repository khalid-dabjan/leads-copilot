/** A small inline icon set (1.5px strokes, 16px grid), so the console needs no icon library. */
type P = { className?: string; title?: string };
const base = (className = "size-4") => ({ className, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true });

export const Check = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);
export const Alert = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M8 2.5l6 10.5H2L8 2.5z" />
    <path d="M8 6.5v3M8 11.5v.01" />
  </svg>
);
export const Cross = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
export const Minus = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M5.5 8h5" />
  </svg>
);
export const Clock = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3l2 1.5" />
  </svg>
);
export const Hand = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M5.5 8V3.8a1 1 0 012 0V7m0-.5V3a1 1 0 012 0v4m0-.5V3.8a1 1 0 012 0v5.7A4.5 4.5 0 017 14a3.5 3.5 0 01-3-1.7L2.5 9.6a1 1 0 011.6-1.2L5.5 10" />
  </svg>
);
export const Pencil = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M10.5 3l2.5 2.5L6 12.5H3.5V10L10.5 3z" />
  </svg>
);
export const Send = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M2.5 8l11-5.5L9 13.5 7.5 9 2.5 8z" />
  </svg>
);
export const Refresh = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M13 8a5 5 0 11-1.5-3.6M13 2.5v3h-3" />
  </svg>
);
export const ChevronLeft = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M10 3.5L5.5 8l4.5 4.5" />
  </svg>
);
export const ChevronRight = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M6 3.5L10.5 8 6 12.5" />
  </svg>
);
export const Phone = ({ className }: P) => (
  <svg {...base(className)}>
    <rect x="4.5" y="1.5" width="7" height="13" rx="1.5" />
    <path d="M7 12.5h2" />
  </svg>
);
export const Spark = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2L12 12M12 4l-1.8 1.8M5.8 10.2L4 12" />
  </svg>
);
