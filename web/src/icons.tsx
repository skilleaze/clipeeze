// Minimal line icons (1.5px stroke) used across the interface.
const base = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

export const Close = (p: { size?: number }) => <svg {...base} width={p.size || 14} height={p.size || 14}><path d="M6 6l12 12M18 6L6 18" /></svg>
export const Download = () => <svg {...base}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
export const Chevron = () => <svg {...base} width={12} height={12}><path d="M6 9l6 6 6-6" /></svg>
export const Play = () => <svg {...base} width={13} height={13}><path d="M8 5l11 7-11 7z" /></svg>
export const Replay = () => <svg {...base} width={14} height={14}><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" /></svg>
export const Plus = () => <svg {...base} width={18} height={18}><path d="M12 5v14M5 12h14" /></svg>
export const Lock = () => <svg {...base} width={14} height={14}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
