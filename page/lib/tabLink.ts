import { createContext, useContext } from "react";

/** The address the board's tab has now (`ctx.tabPath`): each click on a link or a notification gives it a new one, also
 *  while the board is open. Apart from `ctx`, which stays the same object, so nothing is subscribed or read again. */
export const TabLinkContext = createContext<string | undefined>(undefined);
export const useTabLink = () => useContext(TabLinkContext);
