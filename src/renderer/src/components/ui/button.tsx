import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "group/button relative isolate inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        primary: "bg-primary text-primary-foreground hover:bg-primary/90",
        outline:
          "border-border bg-background text-foreground hover:bg-muted aria-expanded:bg-muted",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted",
        destructive: "bg-destructive/10 text-status-destructive-foreground hover:bg-destructive/20",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-9 px-3",
        sm: "h-8 px-2.5",
        xs: "h-8 px-2.5",
        lg: "h-9 px-3",
        icon: "size-9",
        "icon-xs": "size-8 p-0",
        "icon-sm": "size-8 p-0",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  snow = true,
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & { snow?: boolean }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(
        buttonVariants({ variant, size, className }),
      )}
      {...props}
    >
      {snow && (
        <span data-button-snow="true" className="pointer-events-none absolute inset-x-0 -top-1.5 z-10 h-3.5 drop-shadow-[0_2px_1px_rgba(0,0,0,0.2)]" aria-hidden="true">
          <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="!h-full !w-full">
            <path
              fill="var(--seasonal-snow)"
              d="M2 11 C1 6 5 3 13 3 C30 0 69 1 87 3 C96 4 99 7 98 11 C97 14 94 14 91 12 C87 10 84 11 81 16 C78 21 74 21 71 16 C68 11 66 10 62 13 C56 18 51 21 44 19 C36 17 32 13 27 14 C21 15 18 18 13 17 C7 16 4 14 2 11 Z"
            />
          </svg>
        </span>
      )}
      {children}
    </ButtonPrimitive>
  )
}

export { Button, buttonVariants }
