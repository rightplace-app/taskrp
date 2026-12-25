// Stands in for react-remove-scroll, which would load the other repository's React in a test: it draws its child.
import type { ReactNode } from "react";
export const RemoveScroll = ({ children }: { children?: ReactNode }) => children;
