import { CaretDown } from "@phosphor-icons/react";
import type { ComponentPropsWithoutRef } from "react";

export function SelectField({ className, ...props }: ComponentPropsWithoutRef<"select">) {
  return (
    <span className={`select-field${className ? ` ${className}` : ""}`}>
      <select {...props} />
      <CaretDown aria-hidden="true" size={14} />
    </span>
  );
}
