import type { CSSProperties } from "react";

export default function RightPlaceIcon({
  color,
  size = 18,
  className = "",
  style,
}: {
  color?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const finalColor = color || "currentColor";
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 232 238" fill="none" xmlns="http://www.w3.org/2000/svg" style={style}>
      <rect x="55.0001" y="238" width="208" height="8.00001" transform="rotate(-90 55.0001 238)" fill={finalColor} fillOpacity="0.79" />
      <rect x="89" y="210" width="208" height="8.00001" transform="rotate(-90 89 210)" fill={finalColor} fillOpacity="0.79" />
      <rect x="107" y="213" width="208" height="8.00001" transform="rotate(-90 107 213)" fill={finalColor} fillOpacity="0.79" />
      <rect x="72" y="220" width="207" height="8.00001" transform="rotate(-90 72 220)" fill={finalColor} fillOpacity="0.79" />
      <rect y="169.377" width="207.625" height="8" transform="rotate(-30 0 169.377)" fill={finalColor} />
      <rect x="42.0217" y="185.411" width="207.625" height="8" transform="rotate(-30 42.0217 185.411)" fill={finalColor} />
      <rect x="47.7491" y="202.251" width="207.625" height="8" transform="rotate(-30 47.7491 202.251)" fill={finalColor} />
      <rect x="24.0676" y="175.629" width="207.625" height="8" transform="rotate(-30 24.0676 175.629)" fill={finalColor} />
    </svg>
  );
}
