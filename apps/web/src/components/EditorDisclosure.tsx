import type { PointerEventHandler, ReactNode } from "react";

export function EditorDisclosure({
  label,
  children,
  above = false,
  onPointerDown,
}: {
  label: string;
  children: ReactNode;
  above?: boolean;
  onPointerDown?: PointerEventHandler<HTMLElement>;
}) {
  return (
    <details
      name="editor-disclosure"
      className="pointer-events-auto"
      onPointerDown={onPointerDown}
      onKeyDown={(event) => {
        const disclosure = event.currentTarget;
        if (
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          event.defaultPrevented ||
          !disclosure.open
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        disclosure.open = false;
        disclosure.querySelector("summary")?.focus({ preventScroll: true });
      }}
    >
      <summary className="cursor-pointer rounded-control border border-border-subtle bg-surface-panel px-2 py-1.5 text-helper font-medium text-text-primary hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        {label}
      </summary>
      <div
        className={`absolute right-0 z-10 max-h-56 w-[min(15rem,calc(100vw-3rem))] max-w-full overflow-auto rounded-control border border-border-subtle bg-surface-panel p-3 text-body shadow-lg ${above ? "bottom-full mb-1" : "top-full mt-1"}`}
      >
        {children}
      </div>
    </details>
  );
}
