import { type KeyboardEvent, useRef } from "react";

export type TabSpec<K extends string> = { key: K; label: string };

type Props<K extends string> = {
  tabs: ReadonlyArray<TabSpec<K>>;
  value: K;
  onChange: (key: K) => void;
  label: string;
  /** Ids are `${idPrefix}-tab-${key}`; the panel must be `${idPrefix}-panel` and labelled by the tab. */
  idPrefix: string;
};

/** WAI-ARIA tabs: one tab stop, arrow keys / Home / End move and activate. */
export function Tabs<K extends string>({ tabs, value, onChange, label, idPrefix }: Props<K>) {
  const refs = useRef(new Map<K, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const target =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = tabs[target];
    if (!next) return;
    onChange(next.key);
    refs.current.get(next.key)?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.key}
          ref={(el) => {
            if (el) refs.current.set(tab.key, el);
            else refs.current.delete(tab.key);
          }}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${tab.key}`}
          aria-selected={value === tab.key}
          aria-controls={`${idPrefix}-panel`}
          tabIndex={value === tab.key ? 0 : -1}
          onClick={() => onChange(tab.key)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
