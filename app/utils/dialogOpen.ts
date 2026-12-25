/** Shortcuts keep out of the way of a dialog or an open menu, which have keys of their own. */
export const dialogOpen = (): boolean =>
  document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]',
  ) !== null;
