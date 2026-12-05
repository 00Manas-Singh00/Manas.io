import { cn } from "@/lib/utils";

/**
 * Type printed in two plates. At rest the second plate (riso pink) sits exactly under
 * the ink and can't be seen; hovering the nearest `.group`, or the text itself when
 * `hover` is set, lets it slip a hair out of register with a little overshoot, and it
 * slides back when the pointer leaves. The plate is a pseudo-element with alt text "",
 * so screen readers read the title once.
 */
export function Misregister({
  text,
  hover = false,
  className,
}: {
  text: string;
  /** Trigger on hovering the text itself rather than a `.group` ancestor. */
  hover?: boolean;
  className?: string;
}) {
  return (
    <span data-reg={text} className={cn("reg", hover && "reg-self", className)}>
      {text}
    </span>
  );
}
