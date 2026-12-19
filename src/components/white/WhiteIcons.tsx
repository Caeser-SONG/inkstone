import type { CSSProperties } from "react";

const paths = {
  search: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15 15 4 4"/>',
  note: '<path d="M6 5.5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-6l-4 3v-3H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"/><path d="M8 10h8m-8 3h5"/>',
  focus: '<path d="M9 4H6a2 2 0 0 0-2 2v3m11-5h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3m-6 0H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="2"/>',
  unfocus: '<path d="M4 9h3a2 2 0 0 0 2-2V4m6 0v3a2 2 0 0 0 2 2h3m0 6h-3a2 2 0 0 0-2 2v3m-6 0v-3a2 2 0 0 0-2-2H4"/>',
  list: '<path d="M9 6h10M9 12h10M9 18h10M5 6h.01M5 12h.01M5 18h.01"/>',
  paragraph: '<path d="M13 5h-3a4 4 0 1 0 0 8h3m0-8v14m4-14v14"/>',
  check: '<path d="m5 12 4 4L19 7"/>',
  cloud: '<path d="M7 18H6a4 4 0 0 1-.88-7.9 6.5 6.5 0 0 1 12.42 1.06A3.45 3.45 0 0 1 18 18h-1"/><path d="m9 16 2 2 4-4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="m12 7-5 5 5 5m-5-5h8a4 4 0 0 1 4 4"/>',
  cover: '<rect x="5" y="8" width="14" height="15" rx="3"/><path d="m10 5 2-2 2 2M5 21h14"/>',
  roof: '<path d="m3 12 9-7 9 7M6 11v9h12v-9m-9 2h6m-6 3h6"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.6"/><path d="M4 4v4.6h4.6M12 8v4l2.8 1.8"/>',
  sparkle: '<path d="M12 3.5 13.7 9l5.3 1.7-5.3 1.7L12 17.9l-1.7-5.5L5 10.7 10.3 9 12 3.5Z"/><path d="M19 15.5v3M17.5 17h3"/>',
  collapse: '<path d="m6 15 6-6 6 6"/>',
};

export type WhiteIconName = keyof typeof paths;

export function WhiteIcon({
  name,
  size,
  style,
}: {
  name: WhiteIconName;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      className="i"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ width: size, height: size, ...style }}
      dangerouslySetInnerHTML={{ __html: paths[name] }}
    />
  );
}
