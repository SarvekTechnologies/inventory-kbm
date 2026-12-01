"use client";

import { motion, type HTMLMotionProps } from "motion/react";

/** Subtle entrance used for pages and panels. Reduced motion is honoured via MotionConfig. */
export function FadeIn({ transition, ...props }: HTMLMotionProps<"div">) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut", ...transition }}
      {...props}
    />
  );
}
