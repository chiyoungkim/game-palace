/** "Tap 3 selected" when something is selected, "Tap all" otherwise. */
export const bulkLabel = (verb: string, selected: number): string => (selected > 0 ? `${verb} ${selected} selected` : `${verb} all`);
export const plural = (n: number, name: string): string => `${n} ${name}${n === 1 || /s$/i.test(name) ? "" : "s"}`;
