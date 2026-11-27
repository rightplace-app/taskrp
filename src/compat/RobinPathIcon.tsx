import type { CSSProperties } from "react";

export default function RobinPathIcon({
  color,
  size = 18,
  className = "",
  style,
}: {
  color?: string;
  size?: number | string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={className}
      style={{
        width: size,
        height: size,
        backgroundColor: color || "currentColor",
        maskImage: "url(/robinpath-icon.svg)",
        maskSize: "contain",
        maskRepeat: "no-repeat",
        maskPosition: "center",
        WebkitMaskImage: "url(/robinpath-icon.svg)",
        WebkitMaskSize: "contain",
        WebkitMaskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        ...style,
      }}
    />
  );
}
