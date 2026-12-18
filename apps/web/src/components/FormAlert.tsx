import { AlertCircle } from "lucide-react";

export function FormAlert({
  message,
  retryAction,
}: {
  message: string;
  retryAction?: () => void;
}) {
  return (
    <div
      role="alert"
      className="mb-4 flex items-start gap-2 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-body text-danger"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words">{message}</p>
        {retryAction ? (
          <button
            type="button"
            onClick={retryAction}
            className="parley-link mt-1 text-helper underline"
          >
            Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}
