import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      type = "text",
      label,
      error,
      helperText,
      leadingIcon,
      trailingIcon,
      id,
      disabled,
      ...props
    },
    ref
  ) => {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    return (
      <div className="w-full flex flex-col gap-1 text-left font-base">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-text select-none"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center w-full">
          {leadingIcon && (
            <div className="absolute left-3 flex items-center pointer-events-none text-text/60">
              {leadingIcon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            type={type}
            disabled={disabled}
            aria-invalid={!!error}
            aria-describedby={
              error ? errorId : helperText ? helperId : undefined
            }
            className={cn(
              "w-full min-h-[44px] px-3 py-2 bg-surface text-text rounded-md border",
              "transition-all duration-base",
              "placeholder:text-text/40",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-primary",
              error
                ? "border-error focus-visible:ring-error"
                : "border-text/20 focus-visible:border-primary",
              leadingIcon ? "pl-10" : "",
              trailingIcon ? "pr-10" : "",
              disabled && "opacity-50 cursor-not-allowed bg-background",
              className
            )}
            {...props}
          />
          {trailingIcon && (
            <div className="absolute right-3 flex items-center pointer-events-none text-text/60">
              {trailingIcon}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="text-xs text-error font-medium">
            {error}
          </p>
        )}
        {!error && helperText && (
          <p id={helperId} className="text-xs text-text/60">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = "Input";
