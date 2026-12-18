import { useState, type Ref } from "react";
import { Eye, EyeOff } from "lucide-react";

export type TextFieldProps = {
  id: string;
  name: string;
  label: string;
  type?: "text" | "email" | "password";
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  helper?: string | undefined;
  autoComplete?: string | undefined;
  inputMode?: "email" | "text" | undefined;
  autoFocus?: boolean | undefined;
  disabled?: boolean | undefined;
  placeholder?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
};

export function TextField({
  id,
  name,
  label,
  type = "text",
  value,
  onChange,
  error,
  helper,
  autoComplete,
  inputMode,
  autoFocus,
  disabled,
  placeholder,
  inputRef,
}: TextFieldProps) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === "password";
  const resolvedType = isPassword && showPassword ? "text" : type;
  // Only describe the field by messages that are actually rendered. The
  // helper paragraph is hidden while an error is shown.
  const helperId = helper && !error ? `${id}-helper` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy =
    [errorId, helperId].filter(Boolean).join(" ") || undefined;

  return (
    <div>
      <label htmlFor={id} className="parley-label mb-1">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          name={name}
          type={resolvedType}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={isPassword ? "parley-input pr-11" : "parley-input"}
          autoComplete={autoComplete}
          inputMode={inputMode}
          autoFocus={autoFocus}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy}
        />
        {isPassword ? (
          <button
            type="button"
            className="parley-icon-button absolute right-1 top-1/2 -translate-y-1/2"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            aria-controls={id}
            onClick={() => setShowPassword((current) => !current)}
            disabled={disabled}
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} className="mt-1 break-words text-helper text-danger">
          {error}
        </p>
      ) : helper ? (
        <p
          id={helperId}
          className="mt-1 break-words text-helper text-text-secondary"
        >
          {helper}
        </p>
      ) : null}
    </div>
  );
}
