type Props = {
  /** What the list screen holds, named in the control so a screen reader knows where Back goes. */
  to: string;
  onBack: () => void;
};

/** Phone only (shown by CSS): returns from the reader screen to the list screen. */
export function ReaderBack({ to, onBack }: Props) {
  return (
    <button type="button" className="btn ghost reader-back" onClick={onBack}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10 3 5 8l5 5" />
      </svg>
      Back to {to}
    </button>
  );
}
