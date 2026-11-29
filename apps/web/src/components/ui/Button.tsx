import * as React from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "accent"
  | "medical"
  | "electrical"
  | "error"
  | "outline"
  | "ghost";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary: "bg-primary text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  secondary: "bg-secondary text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  accent: "bg-accent text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  medical: "bg-medical text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  electrical: "bg-electrical text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  error: "bg-error text-surface hover:opacity-95 shadow-md active:scale-[0.98]",
  outline: "border-2 border-primary text-primary bg-transparent hover:bg-primary/5 active:scale-[0.98]",
  ghost: "text-text bg-transparent hover:bg-text/5 active:scale-[0.98]",
};

const sizeStyles: Record<ButtonSize, string> = {
  // WCAG AA requirement: All sizes maintain minimum 44x44px interactive hit target
  sm: "min-h-[44px] min-w-[44px] px-3 py-1.5 text-sm",
  md: "min-h-[44px] min-w-[44px] h-11 px-4 py-2 text-base",
  lg: "min-h-[48px] min-w-[48px] h-14 px-6 py-3 text-lg font-medium",
  icon: "min-h-[44px] min-w-[44px] h-11 w-11 p-2 flex items-center justify-center",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "primary",
      size = "md",
      loading = false,
      disabled = false,
      children,
      type = "button",
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-md font-base font-medium select-none cursor-pointer",
          "transition-all duration-base",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary",
          "disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none",
          variantStyles[variant],
          sizeStyles[size],
          className
        )}
        {...props}
      >
        {loading && (
          <svg
            className="animate-spin -ml-1 mr-2 h-4 w-4 text-current"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
