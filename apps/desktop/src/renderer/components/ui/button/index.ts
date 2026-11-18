import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

export { default as Button } from './Button.vue';

export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-transparent disabled:bg-surface-3 disabled:text-[var(--ok-text-disabled)] [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-brand-hover active:bg-brand-active',
        destructive:
          'bg-[var(--ok-danger-strong)] text-white hover:brightness-110 active:brightness-95 focus-visible:ring-destructive',
        outline:
          'border border-[var(--ok-border)] bg-transparent shadow-xs hover:border-[var(--ok-border-strong)] hover:bg-accent hover:text-accent-foreground active:bg-surface-active',
        secondary:
          'border border-[var(--ok-border)] bg-secondary text-secondary-foreground hover:bg-surface-3 active:bg-surface-active',
        quiet:
          'bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)]',
        ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground active:bg-surface-active',
        link: 'text-brand-text underline-offset-4 hover:underline'
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8',
        'icon-lg': 'size-10'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
);
export type ButtonVariants = VariantProps<typeof buttonVariants>;
