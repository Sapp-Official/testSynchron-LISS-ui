/** How the rest of the app tells the pet something nice happened, without knowing whether there is one. */
export type News = "done" | "word";
const listeners = new Set<(news: News) => void>();
export const tellPet = (news: News) => listeners.forEach((hear) => hear(news));
export const petHears = (hear: (news: News) => void) => {
  listeners.add(hear);
  return () => void listeners.delete(hear);
};

/** Asks it to do something in particular. For playing it from Admin. */
type Ask<T> = (trick: T) => void;
let asked: Ask<never> | null = null;
export const onAsked = <T extends string>(ask: Ask<T> | null) => { asked = ask as Ask<never> | null; };
export const askPet = <T extends string>(trick: T) => (asked as Ask<T> | null)?.(trick);
