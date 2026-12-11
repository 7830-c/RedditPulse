import React from "react";

export function DatrixLogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="3.5" fill="#C0143C" />
      <circle cx="18" cy="9" r="2.5" fill="#F472B6" />
      <circle cx="27" cy="9" r="3.5" fill="#C0143C" />
      <circle cx="9" cy="18" r="2.5" fill="#F472B6" />
      <circle cx="18" cy="18" r="3.5" fill="#C0143C" />
      <circle cx="27" cy="18" r="2.5" fill="#F472B6" />
      <circle cx="9" cy="27" r="3.5" fill="#C0143C" />
      <circle cx="18" cy="27" r="2.5" fill="#F472B6" />
      <circle cx="27" cy="27" r="3.5" fill="#C0143C" />
      <line x1="9" y1="9" x2="27" y2="9" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="18" x2="27" y2="18" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="27" x2="27" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="9" x2="9" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="18" y1="9" x2="18" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="27" y1="9" x2="27" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="9" x2="27" y2="27" stroke="#C0143C" strokeWidth="0.8" opacity="0.4" />
      <line x1="27" y1="9" x2="9" y2="27" stroke="#C0143C" strokeWidth="0.8" opacity="0.4" />
    </svg>
  );
}
