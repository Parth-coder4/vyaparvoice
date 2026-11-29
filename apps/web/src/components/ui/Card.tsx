import * as React from "react";
import { cn } from "@/lib/utils";
import type { StoreMode } from "@/lib/dexieDb";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  mode?: StoreMode;
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, mode, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "bg-surface text-text rounded-md shadow-md border border-text/10 p-md",
          "transition-all duration-base",
          mode === "kirana" && "border-l-4 border-l-secondary",
          mode === "medical" && "border-l-4 border-l-medical",
          mode === "electrical" && "border-l-4 border-l-electrical",
          className
        )}
        {...props}
      />
    );
  }
);
Card.displayName = "Card";

export const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5 pb-2", className)}
    {...props}
  />
));
CardHeader.displayName = "CardHeader";

export const CardTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn("font-base text-lg font-bold leading-tight tracking-tight text-text", className)}
    {...props}
  />
));
CardTitle.displayName = "CardTitle";

export const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-text/70", className)}
    {...props}
  />
));
CardDescription.displayName = "CardDescription";

export const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("py-2", className)} {...props} />
));
CardContent.displayName = "CardContent";

export const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center pt-2 gap-2", className)}
    {...props}
  />
));
CardFooter.displayName = "CardFooter";
